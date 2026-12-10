// Compara shared/ingest-core.js com a ingestão do Python (golden.json) e testa validação e alertas.
//   node --test shared/*.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Route } from "./eta.js";
import {
  ValidationError, alertsToFire, buildPushMessage, hasEta, processBatch, resolveTs, validatePayload, vehicleStatus,
} from "./ingest-core.js";

const golden = JSON.parse(readFileSync(new URL("./golden.json", import.meta.url), "utf-8"));

const close = (a, b, eps, msg) => {
  if (a === null || b === null || a === undefined || b === undefined) return assert.equal(a ?? null, b ?? null, msg);
  assert.ok(Math.abs(a - b) <= eps, `${msg}: JS=${a} Python=${b}`);
};

function compareState(js, py, where) {
  for (const k of ["s", "speed_ema_kmh", "ts", "lat", "lon", "speed_kmh", "rx"]) close(js[k], py[k], 1e-6, `${where} ${k}`);
  close(js.offroute_m, py.offroute_m, 0.06, `${where} offroute_m`);
  assert.equal(js.sats ?? null, py.sats ?? null, `${where} sats`);
  close(js.hdop, py.hdop, 1e-9, `${where} hdop`);
  assert.equal(js.jumps ?? 0, py.jumps ?? 0, `${where} jumps`);
}

for (const g of golden.routes) {
  const route = new Route(g.data);

  g.ingest.forEach((seq, n) => {
    test(`rota ${g.name}: sequência de ingestão ${n + 1} (${seq.length} pontos)`, () => {
      let prev = null;
      seq.forEach((step, i) => {
        const r = processBatch("v1", prev, route, [step.fix], step.now);
        const where = `passo ${i}`;
        const flag = Object.keys(r.rejected)[0] ?? null;
        assert.equal(flag, step.flag, `${where} descarte`);
        assert.equal(r.accepted, step.flag ? 0 : 1, `${where} aceito`);
        compareState(r.state, step.state, where);
        for (const st of step.status) {
          const [status, age] = vehicleStatus(r.state, route.cfg, st.now);
          assert.equal(status, st.status, `${where} status em +${st.now - step.now}s`);
          assert.equal(age, st.age, `${where} idade em +${st.now - step.now}s`);
        }
        assert.equal(r.logRows.length, 1);
        assert.equal(r.logRows[0].flag, step.flag ?? "");
        prev = r.state;
      });
    });
  });

  test(`rota ${g.name}: lotes fora de ordem (${g.batches.length})`, () => {
    g.batches.forEach((b, i) => {
      const r = processBatch("v1", b.prev, route, b.fixes, b.now);
      compareState(r.state, b.state, `lote ${i}`);
      assert.deepEqual(r.rejected, b.rejected, `lote ${i} descartados`);
      assert.equal(r.logRows.length, b.fixes.length, `lote ${i} linhas de log`);
    });
  });
}

// ---------------------------------------------------------------- unidade
const rota = () => new Route(golden.routes[0].data);
const okFix = (lat, lon, extra = {}) => ({
  lat, lon, speed_kmh: 15, course: null, sats: 8, hdop: 1, ts: null, age_ms: null, ...extra,
});

test("processBatch não altera o estado anterior", () => {
  const route = rota();
  const [lat, lon] = route.path[2];
  const a = processBatch("v1", null, route, [okFix(lat, lon)], 1000).state;
  const copia = structuredClone(a);
  processBatch("v1", a, route, [okFix(lat, lon)], 1030);
  assert.deepEqual(a, copia);
});

test("age_ms tem prioridade sobre ts do GPS; ts absurdo cai no relógio do servidor", () => {
  assert.equal(resolveTs({ age_ms: 4000, ts: 5 }, 1000), 996);
  assert.equal(resolveTs({ age_ms: null, ts: 990 }, 1000), 990);
  assert.equal(resolveTs({ age_ms: null, ts: 12345 }, 1_800_000_000), 1_800_000_000);
  assert.equal(resolveTs({ age_ms: null, ts: null }, 1000), 1000);
  assert.equal(resolveTs({ age_ms: 90_000_000, ts: null }, 1000), 1000); // > 24 h: ignora
});

test("pontos com poucos satélites / HDOP alto são descartados e logados com flag", () => {
  const route = rota();
  const [lat, lon] = route.path[1];
  const r = processBatch("v1", null, route, [okFix(lat, lon, { sats: 3 }), okFix(lat, lon, { hdop: 9 })], 1000);
  assert.deepEqual(r.rejected, { poucos_sats: 1, hdop_alto: 1 });
  assert.equal(r.accepted, 0);
  assert.equal(r.state.s, null);
  assert.deepEqual(r.logRows.map((l) => l.flag).sort(), ["hdop_alto", "poucos_sats"]);
});

test("salto de 500 m é descartado; depois de 4 saltos seguidos o servidor aceita", () => {
  const route = rota();
  const [lat, lon] = route.path[3];
  let st = processBatch("v1", null, route, [okFix(lat, lon)], 1000).state;
  const longe = (t) => processBatch("v1", st, route, [okFix(lat + 0.0045, lon)], t);
  const flags = [];
  for (let i = 1; i <= 5; i++) {
    const r = longe(1000 + i); // 500 m em poucos segundos = >360 km/h
    flags.push(Object.keys(r.rejected)[0] ?? "aceito");
    st = r.state;
  }
  assert.deepEqual(flags, ["salto", "salto", "salto", "salto", "aceito"]);
});

test("ponto antigo do buffer só é logado", () => {
  const route = rota();
  const [lat, lon] = route.path[1];
  const st = processBatch("v1", null, route, [okFix(lat, lon)], 1000).state;
  const r = processBatch("v1", st, route, [okFix(lat, lon, { age_ms: 600_000 })], 1010);
  assert.deepEqual(r.rejected, { antigo: 1 });
  assert.equal(r.state.ts, st.ts);
});

test("status do veículo", () => {
  const cfg = { stale_after_s: 90, max_offroute_m: 80 };
  assert.deepEqual(vehicleStatus({ ts: 1000, rx: 1000, offroute_m: 3 }, cfg, 1010), ["ok", 10]);
  assert.deepEqual(vehicleStatus({ ts: 1000, rx: 1000, offroute_m: 200 }, cfg, 1010), ["fora da rota", 10]);
  assert.deepEqual(vehicleStatus({ ts: 1000, rx: 1190, offroute_m: 3 }, cfg, 1200), ["gps fraco", 200]);
  assert.deepEqual(vehicleStatus({ ts: 1000, rx: 1000, offroute_m: 3 }, cfg, 1500), ["sem sinal", 500]);
  assert.deepEqual(vehicleStatus({ ts: 0, rx: 0 }, cfg, 1500), ["sem sinal", null]);
  assert.ok(hasEta("ok") && hasEta("fora da rota") && !hasEta("gps fraco") && !hasEta("sem sinal"));
});

// ---------------------------------------------------------------- validação
test("validatePayload: lote, ponto único e padrões", () => {
  const ok = validatePayload({ id: "fantasmao-1", fixes: [{ lat: -5, lon: -42 }, { lat: -5.1, lon: -42.1, speed_kmh: 10 }] });
  assert.equal(ok.fixes.length, 2);
  assert.equal(ok.fixes[0].speed_kmh, 0);
  assert.equal(ok.fixes[0].age_ms, null);
  assert.equal(validatePayload({ lat: -5, lon: -42 }).id, "fantasmao-1");
  assert.equal(validatePayload({ lat: -5, lon: -42 }).fixes.length, 1);
  assert.equal(validatePayload({}).fixes.length, 0); // sem pontos: ok, received 0
});

test("validatePayload recusa lixo com ValidationError (status 400)", () => {
  const ruins = [
    null, [], "x",
    { id: "" }, { id: "a b" }, { id: "x".repeat(41) },
    { fixes: "x" }, { fixes: Array.from({ length: 301 }, () => ({ lat: 1, lon: 1 })) },
    { fixes: [{ lat: 91, lon: 0 }] }, { fixes: [{ lat: 0, lon: 181 }] }, { fixes: [{ lat: "1", lon: 1 }] },
    { fixes: [{ lat: 1, lon: 1, speed_kmh: -1 }] }, { fixes: [{ lat: 1, lon: 1, speed_kmh: 500 }] },
    { fixes: [{ lat: 1, lon: 1, age_ms: -5 }] }, { fixes: [{ lat: 1, lon: 1, sats: 1.5 }] },
    { fixes: [null] }, { fixes: [{ lat: NaN, lon: 1 }] },
  ];
  for (const b of ruins) {
    assert.throws(() => validatePayload(b), (e) => e instanceof ValidationError && e.status === 400, JSON.stringify(b)?.slice(0, 60));
  }
});

// ---------------------------------------------------------------- alertas
test("alertsToFire: dispara só quando o ETA <= minutos, uma vez e sem expirar", () => {
  const route = rota();
  const ccn = route.stopById("ccn");
  const state = { s: (ccn.s - 900 + route.length) % route.length, speed_kmh: 18, speed_ema_kmh: 18, ts: 1000, rx: 1000, offroute_m: 2 };
  const e = route.eta(state, "ccn", 1000 * 1000);
  const minutos = Math.ceil(e.eta_s / 60);
  const mk = (extra) => ({ id: "a", stop_id: "ccn", minutes: minutos, push_token: "ExponentPushToken[x]", fired_at: null, expires_at: 5000, ...extra });

  assert.equal(alertsToFire([mk({})], route, state, 1000).length, 1);
  assert.equal(alertsToFire([mk({ minutes: Math.max(1, minutos - 3) })], route, state, 1000).length, 0, "ainda longe");
  assert.equal(alertsToFire([mk({ fired_at: "2026-01-01T00:00:00Z" })], route, state, 1000).length, 0, "já disparado");
  assert.equal(alertsToFire([mk({ expires_at: 900 })], route, state, 1000).length, 0, "expirado");
  assert.equal(alertsToFire([mk({ expires_at: "1970-01-01T00:10:00Z" })], route, state, 1000).length, 0, "expirado (ISO)");
  assert.equal(alertsToFire([mk({ stop_id: "nao-existe" })], route, state, 1000).length, 0);
  assert.equal(alertsToFire([mk({})], route, { ...state, ts: 100, rx: 100 }, 1000).length, 0, "sem sinal");
  assert.equal(alertsToFire([mk({})], route, null, 1000).length, 0);
});

test("buildPushMessage", () => {
  const msg = buildPushMessage({ push_token: "ExponentPushToken[x]", stop_id: "ccn" }, "CCN", { eta_s: 170, status: "a caminho" });
  assert.equal(msg.to, "ExponentPushToken[x]");
  assert.match(msg.body, /chega em ~3 min na parada CCN/);
  assert.equal(msg.data.url, "fantasmao://parada/ccn");
  assert.equal(msg.channelId, "chegada");
  assert.match(buildPushMessage({ push_token: "t", stop_id: "a" }, "A", { eta_s: 10, status: "a caminho" }).body, /está chegando/);
});
