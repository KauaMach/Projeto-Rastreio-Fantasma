// Testa os handlers das Edge Functions (ingest, alerts, save-route) com um banco em memória.
// Roda no Node (>= 22.18, que lê TypeScript direto):  node --test supabase/functions/_tests/*.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleIngest } from "../ingest/handler.ts";
import { handleAlerts } from "../alerts/handler.ts";
import { handleSaveRoute } from "../save-route/handler.ts";
import { routeLoader } from "../_shared/route.ts";
import { safeEqual } from "../_shared/http.ts";
import { Route } from "../_shared/eta.js";

const routeData = JSON.parse(readFileSync(new URL("../../../tests/fixtures/route_teste.json", import.meta.url), "utf-8"));
const TOKEN = "ExponentPushToken[abcDEF123_-xyz]";
const KEY = "chave-secreta-de-teste";
const NOW = 1_800_000_000;

/** Banco em memória com a mesma interface do Store. */
function fakeStore({ route = routeData, admins = ["admin@ufpi.br"] } = {}) {
  const db = { route: route && structuredClone(route), vehicles: new Map(), fixes: [], alerts: [], admins: new Set(admins), calls: [] };
  let seq = 0;
  const active = (a, nowIso) => a.fired_at === null && Date.parse(a.expires_at) > Date.parse(nowIso);
  const store = {
    db,
    getRoute: async () => (db.route ? structuredClone(db.route) : null),
    saveRoute: async (data) => { db.route = structuredClone(data); },
    getVehicle: async (id) => (db.vehicles.has(id) ? { ...db.vehicles.get(id), updated_at: "x" } : null),
    listVehicles: async () => [...db.vehicles.values()].map((v) => ({ ...v })),
    saveVehicle: async (row) => { db.calls.push("saveVehicle"); db.vehicles.set(row.id, { ...row }); },
    setVehicleS: async (id, s) => { db.vehicles.get(id).s = s; },
    insertFixes: async (rows) => { db.fixes.push(...rows); },
    pendingAlerts: async () => db.alerts.filter((a) => active(a, new Date(NOW * 1000).toISOString())),
    claimAlert: async (id) => { const a = db.alerts.find((x) => x.id === id); if (a.fired_at) return false; a.fired_at = "agora"; return true; },
    deleteAlertsByToken: async (t) => { db.alerts = db.alerts.filter((a) => a.push_token !== t); },
    listAlerts: async (t) => db.alerts.filter((a) => a.push_token === t && active(a, new Date(NOW * 1000).toISOString())),
    upsertAlert: async (a) => {
      const ex = db.alerts.find((x) => x.push_token === a.push_token && x.stop_id === a.stop_id && x.fired_at === null);
      if (ex) { ex.minutes = a.minutes; return ex.id; }
      const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
      db.alerts.push({ id, ...a, fired_at: null, expires_at: new Date((NOW + 7200) * 1000).toISOString() });
      return id;
    },
    deleteAlert: async (id, t) => { const n = db.alerts.length; db.alerts = db.alerts.filter((a) => !(a.id === id && a.push_token === t)); return db.alerts.length < n; },
    isAdmin: async (e) => db.admins.has(e.toLowerCase()),
  };
  return store;
}

function ingestDeps(store, extra = {}) {
  const pushes = [];
  return {
    pushes,
    deps: {
      store, loadRoute: routeLoader(store), ingestKey: KEY, now: () => NOW,
      fetch: async (url, init) => {
        pushes.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ data: JSON.parse(init.body).map(() => ({ status: "ok" })) }));
      },
      ...extra,
    },
  };
}

const post = (url, body, headers = {}) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const ingestReq = (body, key = KEY) => post("http://x/ingest", body, key ? { "x-api-key": key } : {});
const fix = (lat, lon, extra = {}) => ({ lat, lon, speed_kmh: 15, sats: 8, hdop: 1, age_ms: 1000, ...extra });

// ---------------------------------------------------------------- ingest
test("ingest: grava estado e histórico e responde como o FastAPI", async () => {
  const store = fakeStore();
  const { deps } = ingestDeps(store);
  const [lat, lon] = routeData.path[2];
  const res = await handleIngest(ingestReq({ id: "fantasmao-1", fixes: [fix(lat, lon), fix(lat, lon, { sats: 2 })] }), deps);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, received: 2, rejected: { poucos_sats: 1 } });
  const v = store.db.vehicles.get("fantasmao-1");
  assert.ok(v.s > 0 && v.ts > 0 && v.rx === NOW);
  assert.equal(v.updated_at, undefined, "só colunas conhecidas vão para o banco");
  assert.equal(store.db.fixes.length, 2);
  assert.deepEqual(store.db.fixes.map((f) => f.flag).sort(), ["", "poucos_sats"]);
});

test("ingest: chave errada/ausente = 401 e nada é gravado", async () => {
  const store = fakeStore();
  const { deps } = ingestDeps(store);
  for (const key of ["errada", "", null]) {
    const res = await handleIngest(ingestReq({ lat: -5, lon: -42 }, key), deps);
    assert.equal(res.status, 401);
  }
  assert.equal(store.db.vehicles.size, 0);
  assert.equal(store.db.fixes.length, 0);
});

test("ingest: servidor sem INGEST_KEY configurada = 500 (não aceita tudo)", async () => {
  const { deps } = ingestDeps(fakeStore(), { ingestKey: "" });
  assert.equal((await handleIngest(ingestReq({ lat: -5, lon: -42 }, ""), deps)).status, 500);
});

test("ingest: payload ruim = 400 (o firmware descarta o lote); método errado = 405", async () => {
  const { deps } = ingestDeps(fakeStore());
  assert.equal((await handleIngest(ingestReq("{não é json"), deps)).status, 400);
  assert.equal((await handleIngest(ingestReq({ fixes: [{ lat: 99, lon: 0 }] }), deps)).status, 400);
  assert.equal((await handleIngest(ingestReq({ id: "a b" }), deps)).status, 400);
  assert.equal((await handleIngest(new Request("http://x/ingest", { method: "GET" }), deps)).status, 405);
  const grande = await handleIngest(ingestReq({ fixes: [], pad: "x".repeat(300_000) }), deps);
  assert.equal(grande.status, 413);
});

test("ingest: OPTIONS (CORS) responde 204", async () => {
  const { deps } = ingestDeps(fakeStore());
  const res = await handleIngest(new Request("http://x/ingest", { method: "OPTIONS" }), deps);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
});

test("ingest: lote vazio não mexe no banco; rota ausente = 503", async () => {
  const store = fakeStore();
  const { deps } = ingestDeps(store);
  assert.deepEqual(await (await handleIngest(ingestReq({ id: "v1" }), deps)).json(), { ok: true, received: 0, rejected: {} });
  assert.equal(store.db.calls.length, 0);
  const sem = fakeStore({ route: null });
  const r = await handleIngest(ingestReq({ lat: -5, lon: -42 }), ingestDeps(sem).deps);
  assert.equal(r.status, 503);
});

test("ingest: falha ao gravar histórico não derruba o envio; falha ao gravar estado = 500 (ESP32 reenvia)", async () => {
  const [lat, lon] = routeData.path[2];
  const s1 = fakeStore();
  s1.insertFixes = async () => { throw new Error("banco cheio"); };
  const orig = console.error; console.error = () => {};
  try {
    assert.equal((await handleIngest(ingestReq({ fixes: [fix(lat, lon)] }), ingestDeps(s1).deps)).status, 200);
    const s2 = fakeStore();
    s2.saveVehicle = async () => { throw new Error("fora do ar"); };
    assert.equal((await handleIngest(ingestReq({ fixes: [fix(lat, lon)] }), ingestDeps(s2).deps)).status, 500);
  } finally { console.error = orig; }
});

test("ingest: sequência de dois lotes usa o estado anterior (jumps, ts)", async () => {
  const store = fakeStore();
  const { deps } = ingestDeps(store);
  const [lat, lon] = routeData.path[3];
  await handleIngest(ingestReq({ fixes: [fix(lat, lon, { age_ms: 5000 })] }), deps);
  const res = await handleIngest(ingestReq({ fixes: [fix(lat + 0.0045, lon, { age_ms: 0 })] }), deps); // 500 m em 5 s
  assert.deepEqual((await res.json()).rejected, { salto: 1 });
  assert.equal(store.db.vehicles.get("fantasmao-1").jumps, 1);
});

// ---------------------------------------------------------------- ingest + alertas
async function ônibusAMinutos(store, deps, stopId, metros) {
  const route = new Route(routeData);
  const alvo = route.stopById(stopId);
  const s = (alvo.s - metros + route.length) % route.length;
  // ponto sobre o trajeto na distância s
  let i = 0;
  while (route.cum[i + 1] < s) i++;
  const t = (s - route.cum[i]) / (route.cum[i + 1] - route.cum[i]);
  const [la, lo] = route.path[i], [lb, lob] = route.path[i + 1];
  return handleIngest(ingestReq({ fixes: [fix(la + t * (lb - la), lo + t * (lob - lo), { age_ms: 0 })] }), deps);
}

test("alerta: dispara uma vez só, manda push e marca como disparado", async () => {
  const store = fakeStore();
  const { deps, pushes } = ingestDeps(store);
  const add = await handleAlerts(post("http://x/alerts", { push_token: TOKEN, stop_id: "ccn", minutes: 15 }), { store, loadRoute: deps.loadRoute });
  assert.equal(add.status, 200);

  await ônibusAMinutos(store, deps, "ccn", 300);
  assert.equal(pushes.length, 1, "primeiro lote já está dentro de 15 min");
  assert.equal(pushes[0].url, "https://exp.host/--/api/v2/push/send");
  assert.equal(pushes[0].body[0].to, TOKEN);
  assert.match(pushes[0].body[0].body, /parada CCN/);
  assert.equal(pushes[0].body[0].data.stop_id, "ccn");
  assert.ok(store.db.alerts[0].fired_at);

  await ônibusAMinutos(store, deps, "ccn", 250);
  assert.equal(pushes.length, 1, "não dispara de novo");
});

test("alerta: não dispara enquanto o ônibus está longe; DeviceNotRegistered apaga os alertas do token", async () => {
  const store = fakeStore();
  const { deps, pushes } = ingestDeps(store);
  const loadRoute = deps.loadRoute;
  await handleAlerts(post("http://x/alerts", { push_token: TOKEN, stop_id: "ccn", minutes: 1 }), { store, loadRoute });
  await ônibusAMinutos(store, deps, "ccn", 1500); // ~1,5 km: bem mais que 1 min
  assert.equal(pushes.length, 0);

  deps.fetch = async () => new Response(JSON.stringify({ data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] }));
  await handleAlerts(post("http://x/alerts", { push_token: TOKEN, stop_id: "ccn", minutes: 15 }), { store, loadRoute });
  await ônibusAMinutos(store, deps, "ccn", 200);
  assert.equal(store.db.alerts.length, 0, "token inválido: alertas removidos");
});

test("alerta: falha do Expo Push não derruba o ingest; background é respeitado", async () => {
  const store = fakeStore();
  const bg = [];
  const { deps } = ingestDeps(store, { fetch: async () => { throw new Error("sem rede"); }, background: (p) => bg.push(p) });
  await handleAlerts(post("http://x/alerts", { push_token: TOKEN, stop_id: "ccn", minutes: 15 }), { store, loadRoute: deps.loadRoute });
  const orig = console.error; console.error = () => {};
  try {
    const res = await ônibusAMinutos(store, deps, "ccn", 200);
    assert.equal(res.status, 200);
    assert.equal(bg.length, 1);
    await Promise.all(bg);
  } finally { console.error = orig; }
});

// ---------------------------------------------------------------- alerts
test("alerts: cria, lista, renova, apaga; valida entrada", async () => {
  const store = fakeStore();
  const deps = { store, loadRoute: routeLoader(store) };
  const call = (method, qs = "", body) => handleAlerts(
    new Request(`http://x/alerts${qs}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), deps);

  const a = await (await call("POST", "", { push_token: TOKEN, stop_id: "ccn", minutes: 3 })).json();
  assert.ok(a.ok && a.id);
  const b = await (await call("POST", "", { push_token: TOKEN, stop_id: "ccn", minutes: 5 })).json();
  assert.equal(b.id, a.id, "mesma parada: renova em vez de duplicar");
  assert.equal(store.db.alerts[0].minutes, 5);

  const lista = await (await call("GET", `?push_token=${encodeURIComponent(TOKEN)}`)).json();
  assert.equal(lista.alerts.length, 1);
  const outro = await (await call("GET", `?push_token=${encodeURIComponent("ExponentPushToken[outroCelular1]")}`)).json();
  assert.equal(outro.alerts.length, 0, "um celular não vê alertas de outro");

  const apagaOutro = await (await call("DELETE", `?id=${a.id}&push_token=${encodeURIComponent("ExponentPushToken[outroCelular1]")}`)).json();
  assert.equal(apagaOutro.ok, false, "não apaga alerta de outro token");
  const apaga = await (await call("DELETE", `?id=${a.id}&push_token=${encodeURIComponent(TOKEN)}`)).json();
  assert.equal(apaga.ok, true);

  const status = async (m, qs, body) => (await call(m, qs, body)).status;
  assert.equal(await status("POST", "", { push_token: "lixo", stop_id: "ccn", minutes: 3 }), 400);
  assert.equal(await status("POST", "", { push_token: TOKEN, stop_id: "ccn", minutes: 0 }), 400);
  assert.equal(await status("POST", "", { push_token: TOKEN, stop_id: "ccn", minutes: 16 }), 400);
  assert.equal(await status("POST", "", { push_token: TOKEN, stop_id: "ccn", minutes: 2.5 }), 400);
  assert.equal(await status("POST", "", { push_token: TOKEN, stop_id: "nao-existe", minutes: 3 }), 404);
  assert.equal(await status("POST", "", { push_token: TOKEN, minutes: 3 }), 404);
  assert.equal(await status("DELETE", `?id=nao-e-uuid&push_token=${encodeURIComponent(TOKEN)}`), 400);
  assert.equal(await status("GET", ""), 400);
  assert.equal(await status("PUT", ""), 405);
});

test("alerts: no máximo 5 ativos por celular", async () => {
  const store = fakeStore();
  const deps = { store, loadRoute: routeLoader(store) };
  const ids = routeData.stops.map((s) => s.id).slice(0, 6);
  const codes = [];
  for (const stop_id of ids) {
    codes.push((await handleAlerts(post("http://x/alerts", { push_token: TOKEN, stop_id, minutes: 3 }), deps)).status);
  }
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429]);
  // renovar uma parada que já existe continua permitido
  assert.equal((await handleAlerts(post("http://x/alerts", { push_token: TOKEN, stop_id: ids[0], minutes: 7 }), deps)).status, 200);
});

// ---------------------------------------------------------------- save-route
function saveDeps(store, email = "admin@ufpi.br") {
  let invalidated = 0;
  return {
    deps: {
      store, invalidateRoute: () => { invalidated++; },
      getUserEmail: async (jwt) => (jwt === "jwt-valido" ? email : null),
    },
    invalidated: () => invalidated,
  };
}
const saveReq = (body, jwt = "jwt-valido") => post("http://x/save-route", body, jwt ? { authorization: `Bearer ${jwt}` } : {});

test("save-route: admin salva rota válida, limpa campos calculados e reprojeta veículos", async () => {
  const store = fakeStore();
  store.db.vehicles.set("v1", { id: "v1", lat: routeData.path[3][0], lon: routeData.path[3][1], s: 999999 });
  const { deps, invalidated } = saveDeps(store);
  const nova = structuredClone(routeData);
  nova.name = "Rota nova";
  nova.length_m = 123; nova.warnings = ["x"];
  nova.stops[0].s = 5; nova.stops[0].offroute_m = 1;
  const res = await handleSaveRoute(saveReq(nova), deps);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.ok && body.length_m > 1000);
  assert.equal(store.db.route.name, "Rota nova");
  assert.equal(store.db.route.length_m, undefined);
  assert.equal(store.db.route.warnings, undefined);
  assert.equal(store.db.route.stops[0].s, undefined);
  assert.equal(invalidated(), 1);
  assert.ok(store.db.vehicles.get("v1").s < 5000, "veículo reprojetado na rota nova");
});

test("save-route: sem login = 401, usuário comum = 403, nada é gravado", async () => {
  const store = fakeStore();
  const { deps } = saveDeps(store);
  const antes = JSON.stringify(store.db.route);
  assert.equal((await handleSaveRoute(saveReq(routeData, null), deps)).status, 401);
  assert.equal((await handleSaveRoute(saveReq(routeData, "jwt-da-chave-anon"), deps)).status, 401);
  assert.equal((await handleSaveRoute(saveReq(routeData), saveDeps(store, "intruso@gmail.com").deps)).status, 403);
  assert.equal((await handleSaveRoute(saveReq(routeData), saveDeps(store, "ADMIN@UFPI.BR").deps)).status, 200, "e-mail sem diferenciar maiúsculas");
  store.db.route = JSON.parse(antes);
  assert.equal(JSON.stringify(store.db.route), antes);
});

test("save-route: rota inválida = 400 com mensagem e não grava", async () => {
  const store = fakeStore();
  const { deps } = saveDeps(store);
  const ruim = structuredClone(routeData);
  ruim.stops[1].id = ruim.stops[0].id;
  const res = await handleSaveRoute(saveReq(ruim), deps);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /repetido/);
  assert.equal(store.db.route.stops[1].id, routeData.stops[1].id);
  assert.equal((await handleSaveRoute(saveReq([1, 2]), deps)).status, 400);
  assert.equal((await handleSaveRoute(saveReq("{ruim"), deps)).status, 400);
});

// ---------------------------------------------------------------- utilitários
test("safeEqual", () => {
  assert.ok(safeEqual("abc", "abc"));
  assert.ok(!safeEqual("abc", "abd"));
  assert.ok(!safeEqual("abc", "abcd"));
  assert.ok(!safeEqual("", "abc"));
  assert.ok(safeEqual("", ""));
});

test("routeLoader: cache com validade e invalidate()", async () => {
  const store = fakeStore();
  let lidas = 0;
  const orig = store.getRoute;
  store.getRoute = async () => { lidas++; return orig(); };
  let t = 0;
  const load = routeLoader(store, 1000, () => t);
  await load(); await load();
  assert.equal(lidas, 1);
  t = 1500; await load();
  assert.equal(lidas, 2);
  load.invalidate(); await load();
  assert.equal(lidas, 3);
});
