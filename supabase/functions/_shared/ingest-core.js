// ⚠ CÓPIA de shared/ingest-core.js, gerada por tools/sync_shared.sh. NÃO edite aqui: edite shared/ingest-core.js.
// Núcleo de ingestão de posições do Fantasmão (funções puras, sem banco nem rede).
//
// Port de server/app.py (resolve_ts, quality_problem, ingest, vehicle_status).
// Usado pela Edge Function `ingest` e pelos clientes (status do ônibus).
// FONTE ÚNICA: edite em shared/ e rode tools/sync_shared.sh.

import { haversine, pyRound } from "./eta.js";

export const INGEST_DEFAULTS = { minSats: 4, maxHdop: 5, maxSpeedKmh: 120 };

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.status = 400;
  }
}

// ---------------------------------------------------------------- validação do payload
const isObj = (o) => o !== null && typeof o === "object" && !Array.isArray(o);

function numField(o, k, { min = -Infinity, max = Infinity, def = undefined, int = false } = {}) {
  let v = o[k];
  if (v === undefined || v === null) {
    if (def === undefined) throw new ValidationError(`campo '${k}' é obrigatório`);
    return def;
  }
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ValidationError(`campo '${k}' deve ser um número`);
  if (int && !Number.isInteger(v)) throw new ValidationError(`campo '${k}' deve ser inteiro`);
  if (v < min || v > max) throw new ValidationError(`campo '${k}' fora do intervalo`);
  return v;
}

function parseFix(o, where) {
  if (!isObj(o)) throw new ValidationError(`${where} deve ser um objeto`);
  return {
    lat: numField(o, "lat", { min: -90, max: 90 }),
    lon: numField(o, "lon", { min: -180, max: 180 }),
    speed_kmh: numField(o, "speed_kmh", { min: 0, max: 400, def: 0 }),
    course: numField(o, "course", { def: null }),
    sats: numField(o, "sats", { def: null, int: true }),
    hdop: numField(o, "hdop", { def: null }),
    ts: numField(o, "ts", { def: null }),
    age_ms: numField(o, "age_ms", { min: 0, def: null }),
  };
}

/**
 * Valida o corpo enviado pelo ESP32 (mesmas regras do pydantic em server/app.py).
 * @returns {{id: string, fixes: object[]}}
 */
export function validatePayload(body) {
  if (!isObj(body)) throw new ValidationError("o corpo deve ser um objeto JSON");
  const id = body.id ?? "fantasmao-1";
  if (typeof id !== "string" || id.length < 1 || id.length > 40 || !/^[\w.-]+$/.test(id)) {
    throw new ValidationError("campo 'id' inválido (1–40 caracteres: letras, números, _ . -)");
  }
  let fixes = [];
  if (body.fixes !== undefined && body.fixes !== null) {
    if (!Array.isArray(body.fixes)) throw new ValidationError("'fixes' deve ser uma lista");
    if (body.fixes.length > 300) throw new ValidationError("'fixes' aceita no máximo 300 pontos");
    fixes = body.fixes.map((f, i) => parseFix(f, `fixes[${i}]`));
  }
  if (body.lat !== undefined && body.lat !== null && body.lon !== undefined && body.lon !== null) {
    fixes.push(parseFix(body, "corpo"));
  }
  return { id, fixes };
}

// ---------------------------------------------------------------- ingestão
/** Hora do ponto no relógio do SERVIDOR (segundos). age_ms tem prioridade sobre a hora do GPS. */
export function resolveTs(f, now) {
  if (f.age_ms !== null && f.age_ms !== undefined && f.age_ms < 86_400_000) return now - f.age_ms / 1000;
  if (f.ts && Math.abs(f.ts - now) <= 86400) return Number(f.ts);
  return now;
}

function hasPos(st) {
  return st.lat !== null && st.lat !== undefined;
}

function qualityProblem(f, st, ts, o) {
  if (f.sats !== null && f.sats !== undefined && f.sats < o.minSats) return "poucos_sats";
  if (f.hdop !== null && f.hdop !== undefined && f.hdop > o.maxHdop) return "hdop_alto";
  if (hasPos(st) && ts > st.ts) {
    const dist = haversine(st.lat, st.lon, f.lat, f.lon);
    if (dist > 50 && (dist / (ts - st.ts)) * 3.6 > o.maxSpeedKmh) {
      // aceita depois de vários "saltos" seguidos: aí o errado era o ponto anterior
      if ((st.jumps ?? 0) < 4) {
        st.jumps = (st.jumps ?? 0) + 1;
        return "salto";
      }
    }
  }
  st.jumps = 0;
  return null;
}

/**
 * Processa um lote de pontos e devolve o novo estado do veículo.
 * Não altera `prev`.
 * @returns {{state: object, logRows: object[], rejected: Record<string, number>, accepted: number}}
 */
export function processBatch(vid, prev, route, fixes, now, opts = {}) {
  const o = { ...INGEST_DEFAULTS, ...opts };
  const st = prev
    ? { ...prev }
    : { id: vid, s: null, speed_ema_kmh: 0.0, ts: 0.0, lat: null, lon: null, jumps: 0 };
  st.jumps ??= 0;
  st.ts ??= 0;
  st.speed_ema_kmh ??= 0;
  st.rx = now; // recebemos algo (mesmo que descartado)

  const logRows = [];
  const rejected = {};
  let accepted = 0;
  const log = (f, ts, s, off, flag = "") => logRows.push({
    ts, vehicle: vid, lat: f.lat, lon: f.lon, speed_kmh: f.speed_kmh, course: f.course,
    sats: f.sats, hdop: f.hdop, s_m: s, offroute_m: off, gps_ts: f.ts ? Math.trunc(f.ts) : null, flag,
  });
  const reject = (why) => { rejected[why] = (rejected[why] ?? 0) + 1; };

  const sorted = fixes
    .map((f) => ({ f, ts: resolveTs(f, now) }))
    .sort((a, b) => a.ts - b.ts); // estável

  for (const { f, ts } of sorted) {
    if (ts < st.ts) { // ponto antigo do buffer: só loga
      const [s, off] = route.project(f.lat, f.lon);
      log(f, ts, s, off, "antigo");
      reject("antigo");
      continue;
    }
    const problem = qualityProblem(f, st, ts, o);
    if (problem) {
      const [s, off] = route.project(f.lat, f.lon, st.s);
      log(f, ts, s, off, problem);
      reject(problem);
      continue;
    }
    // depois de uma perda de sinal o ônibus pode ter andado bastante
    const dt = st.ts ? ts - st.ts : 0;
    const [s, off] = route.project(f.lat, f.lon, st.s, dt * 15 + 100); // 15 m/s = 54 km/h
    const alpha = 0.3;
    st.speed_ema_kmh = alpha * f.speed_kmh + (1 - alpha) * st.speed_ema_kmh;
    Object.assign(st, {
      lat: f.lat, lon: f.lon, speed_kmh: f.speed_kmh, course: f.course, sats: f.sats,
      hdop: f.hdop, ts, s, offroute_m: Math.round(off * 10) / 10,
    });
    log(f, ts, s, off);
    accepted++;
  }
  return { state: st, logRows, rejected, accepted };
}

// ---------------------------------------------------------------- status
/**
 * "ok" | "fora da rota" | "gps fraco" | "sem sinal" (mesma regra de vehicle_status do app.py).
 * @returns {[string, number|null]} [status, idade em segundos]
 */
export function vehicleStatus(v, cfg, now) {
  const age = v.ts ? Math.trunc(now - v.ts) : null;
  if (age === null || age > cfg.stale_after_s) {
    if (now - (v.rx ?? 0) <= cfg.stale_after_s) return ["gps fraco", age]; // ESP32 manda, mas os pontos são ruins
    return ["sem sinal", age];
  }
  if ((v.offroute_m ?? 0) > cfg.max_offroute_m) return ["fora da rota", age];
  return ["ok", age];
}

export const hasEta = (status) => status === "ok" || status === "fora da rota";

// ---------------------------------------------------------------- alertas de chegada
const toSec = (x) => (x === null || x === undefined ? null : typeof x === "number" ? x : Date.parse(x) / 1000);

/** Alertas que devem disparar agora (não disparados, não expirados, ETA <= minutos pedidos). */
export function alertsToFire(alerts, route, state, now) {
  if (!state) return [];
  const [status] = vehicleStatus(state, route.cfg, now);
  if (!hasEta(status)) return [];
  const out = [];
  for (const a of alerts) {
    if (toSec(a.fired_at) !== null) continue;
    const exp = toSec(a.expires_at);
    if (exp !== null && exp < now) continue;
    const e = route.eta(state, a.stop_id, now * 1000);
    if (e && e.eta_s <= a.minutes * 60) out.push({ alert: a, eta: e });
  }
  return out;
}

/** Mensagem para a Expo Push API. */
export function buildPushMessage(alert, stopName, eta) {
  const quando = eta.status === "na parada" || eta.eta_s < 30
    ? "está chegando"
    : `chega em ~${Math.max(1, pyRound(eta.eta_s / 60))} min`;
  return {
    to: alert.push_token,
    title: "👻 Fantasmão a caminho",
    body: `O circular ${quando} na parada ${stopName}.`,
    sound: "default",
    priority: "high",
    channelId: "chegada",
    data: { stop_id: alert.stop_id, url: `fantasmao://parada/${alert.stop_id}` },
  };
}
