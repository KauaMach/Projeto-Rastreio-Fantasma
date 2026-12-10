// ⚠ CÓPIA de shared/view.js, gerada por tools/sync_shared.sh. NÃO edite aqui: edite shared/view.js.
// Regras de apresentação compartilhadas pelo app web e pelo app Android:
// transformam o estado cru do banco (vehicle_state) no que a tela mostra.
// FONTE ÚNICA: edite em shared/ e rode tools/sync_shared.sh.
import { ageAdjust, haversine, pyRound } from "./eta.js";
import { hasEta, vehicleStatus } from "./ingest-core.js";

/**
 * @typedef {{stop_id: string, distance_m: number, eta_s: number, eta_min: number, stops_before: string[], status: string}} Eta
 * @typedef {{id: string, lat: number|null, lon: number|null, speed_kmh: number|null, speed_ema_kmh: number,
 *            sats: number|null, ts: number, rx: number, s: number|null, offroute_m: number|null,
 *            vstatus: string, age: number|null, etas: Record<string, Eta>}} DerivedVehicle
 */

/** Veículos sem dados há mais que isso (s) somem da tela. */
export const FORGET_AFTER_S = 1800;
export const WALK_M_PER_MIN = 80; // ~4,8 km/h

/**
 * Para cada veículo recente: status, idade do ponto e ETA (já descontada a idade) até cada parada.
 * @param {import("./eta.js").Route} route
 * @param {Iterable<any>} vehicles linhas de vehicle_state
 * @param {number} nowS epoch em segundos
 * @returns {DerivedVehicle[]}
 */
export function deriveVehicles(route, vehicles, nowS, forgetAfterS = FORGET_AFTER_S) {
  const out = [];
  for (const v of vehicles) {
    if (nowS - Math.max(v.rx || 0, v.ts || 0) >= forgetAfterS) continue;
    const [vstatus, age] = vehicleStatus(v, route.cfg, nowS);
    const etas = {};
    if (hasEta(vstatus)) {
      for (const s of route.stops) {
        const e = route.eta(v, s.id, nowS * 1000);
        if (e) etas[s.id] = ageAdjust(e, age ?? 0);
      }
    }
    out.push({ ...v, vstatus, age, etas });
  }
  return out;
}

/**
 * O veículo que chega primeiro à parada: {v, e} ou null.
 * @param {DerivedVehicle[]} vs
 * @param {string} stopId
 * @returns {{v: DerivedVehicle, e: Eta} | null}
 */
export function bestForStop(vs, stopId) {
  let best = null;
  for (const v of vs) {
    const e = v.etas[stopId];
    if (e && (!best || e.eta_s < best.e.eta_s)) best = { v, e };
  }
  return best;
}

/**
 * Paradas na ordem em que o veículo de referência vai passar (sem referência: ordem da rota).
 * @param {import("./eta.js").Route} route
 * @param {DerivedVehicle | null | undefined} ref
 */
export function stopsByPass(route, ref) {
  const stops = [...route.stops];
  if (ref) stops.sort((a, b) => (ref.etas[a.id]?.eta_s ?? 1e9) - (ref.etas[b.id]?.eta_s ?? 1e9));
  return stops;
}

/**
 * Texto curto do ETA: "agora", "<1 min", "5 min" ou "--".
 * @param {Eta | null | undefined} e
 */
export function fmtEta(e) {
  if (!e) return "--";
  if (e.status === "na parada") return "agora";
  return e.eta_min === 0 ? "<1 min" : `${e.eta_min} min`;
}

/**
 * Parada mais próxima de uma coordenada: {stop, distance_m, walk_min} ou null.
 * @param {import("./eta.js").Route} route
 * @param {number} lat
 * @param {number} lon
 */
export function nearestStop(route, lat, lon) {
  let best = null;
  for (const stop of route.stops) {
    const d = haversine(lat, lon, stop.lat, stop.lon);
    if (!best || d < best.distance_m) best = { stop, distance_m: d };
  }
  if (!best) return null;
  return { stop: best.stop, distance_m: pyRound(best.distance_m), walk_min: Math.max(1, pyRound(best.distance_m / WALK_M_PER_MIN)) };
}

/**
 * Tom ("ok" | "warn" | "bad") do status do veículo, para a etiqueta da tela.
 * @param {string} vstatus
 * @returns {"ok" | "warn" | "bad"}
 */
export function statusTone(vstatus) {
  return vstatus === "ok" ? "ok" : vstatus === "fora da rota" ? "warn" : "bad";
}
