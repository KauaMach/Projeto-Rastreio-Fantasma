// ⚠ CÓPIA de shared/eta.js, gerada por tools/sync_shared.sh. NÃO edite aqui: edite shared/eta.js.
// Lógica de rota e previsão de chegada (ETA) do Fantasmão.
//
// Port fiel de server/eta.py. FONTE ÚNICA: edite só shared/eta.js e rode
// `tools/sync_shared.sh` para copiar para a Edge Function, o web e o app Expo.
// O teste shared/eta.test.js compara este arquivo com o Python (shared/golden.json).
//
// ESM puro, sem dependências e sem build: roda em Deno, Node, navegador e React Native.

export const R_EARTH = 6371000.0;
const TZ_OFFSET_MIN = -180; // Teresina: UTC-3, sem horário de verão

// ---------------------------------------------------------------- utilidades
/** round() do Python: arredonda .5 para o par mais próximo. */
export function pyRound(x) {
  if (Math.abs(x % 1) === 0.5) return 2 * Math.round(x / 2);
  return Math.round(x);
}

/** Módulo com resultado no intervalo [0, n), como o % do Python. */
export function mod(a, n) {
  return ((a % n) + n) % n;
}

export function haversine(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const p1 = lat1 * rad, p2 = lat2 * rad;
  const dp = p2 - p1, dl = (lon2 - lon1) * rad;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(a));
}

/** Minuto do dia (0–1439) no horário de Teresina, a partir de epoch em ms. */
export function localMinuteOfDay(nowMs) {
  return mod(Math.floor(nowMs / 60000) + TZ_OFFSET_MIN, 1440);
}

function hm(txt) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(txt));
  if (!m) throw new Error(`horário inválido: ${JSON.stringify(txt)}`);
  const h = +m[1], mi = +m[2];
  if (h > 23 || mi > 59) throw new Error(`horário inválido: ${JSON.stringify(txt)}`);
  return h * 60 + mi;
}

function parseWindows(windows) {
  const out = [];
  for (const w of windows ?? []) {
    if (!Array.isArray(w) || w.length !== 2) {
      throw new Error(`janela de pico inválida: ${JSON.stringify(w)} (use ["11:00", "13:30"])`);
    }
    out.push([hm(w[0]), hm(w[1])]);
  }
  return out;
}

export function inWindow(minuteOfDay, windows) {
  return windows.some(([a, b]) => a <= minuteOfDay && minuteOfDay <= b);
}

function num(v, what) {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} deve ser um número`);
  return v;
}

function latlon(lat, lon, what) {
  lat = num(lat, `${what}: lat`);
  lon = num(lon, `${what}: lon`);
  if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) {
    throw new Error(`${what}: coordenada fora do intervalo`);
  }
  return [lat, lon];
}

const isObj = (o) => o !== null && typeof o === "object" && !Array.isArray(o);

/** Reduz o ETA em `ageS` segundos (idade do ponto de GPS), para a contagem não "pular". */
export function ageAdjust(e, ageS) {
  if (!e || e.status === "na parada") return e;
  const t = Math.max(0, e.eta_s - Math.max(0, ageS || 0));
  return { ...e, eta_s: Math.round(t), eta_min: t >= 30 ? Math.max(1, pyRound(t / 60)) : 0 };
}

// ---------------------------------------------------------------- rota
export class Route {
  /** @param {object} data conteúdo do route.json (lança Error se inválido) */
  constructor(data) {
    if (!isObj(data)) throw new Error("a rota deve ser um objeto JSON");
    this.data = data;
    this.name = data.name ?? "Rota";

    const rawPath = data.path;
    if (!Array.isArray(rawPath) || rawPath.length < 3) {
      throw new Error("'path' precisa de pelo menos 3 pontos [lat, lon]");
    }
    this.path = rawPath.map((p, i) => {
      if (!Array.isArray(p) || p.length !== 2) throw new Error(`path[${i}] deve ser [lat, lon]`);
      return latlon(p[0], p[1], `path[${i}]`);
    });
    const a = this.path[0], z = this.path[this.path.length - 1];
    if (a[0] !== z[0] || a[1] !== z[1]) this.path.push([a[0], a[1]]); // fecha o circuito

    const cfg = data.config ?? {};
    if (!isObj(cfg)) throw new Error("'config' deve ser um objeto");
    this.cfg = {
      cruise_speed_kmh: 18.0,
      min_speed_kmh: 8.0,
      default_dwell_s: 15,
      stale_after_s: 90,
      max_offroute_m: 80,
      peak_windows: [["11:00", "13:30"], ["17:30", "19:00"]],
      ...cfg,
    };
    for (const k of ["cruise_speed_kmh", "min_speed_kmh", "default_dwell_s", "stale_after_s", "max_offroute_m"]) {
      if (num(this.cfg[k], `config.${k}`) < 0) throw new Error(`config.${k} não pode ser negativo`);
    }
    if (this.cfg.cruise_speed_kmh <= 0) throw new Error("config.cruise_speed_kmh deve ser maior que zero");
    this.peak = parseWindows(this.cfg.peak_windows);

    // referência local para converter lat/lon em metros (equiretangular)
    this.lat0 = this.path[0][0];
    this.kx = Math.cos(this.lat0 * Math.PI / 180) * Math.PI / 180 * R_EARTH;
    this.ky = Math.PI / 180 * R_EARTH;
    this.xy = this.path.map(([lat, lon]) => this._toXY(lat, lon));
    this.cum = [0.0];
    for (let i = 1; i < this.xy.length; i++) {
      this.cum.push(this.cum[i - 1] + Math.hypot(this.xy[i][0] - this.xy[i - 1][0], this.xy[i][1] - this.xy[i - 1][1]));
    }
    this.length = this.cum[this.cum.length - 1];
    if (this.length < 50) throw new Error("o trajeto é curto demais (< 50 m)");

    const rawStops = data.stops ?? [];
    if (!Array.isArray(rawStops) || rawStops.length === 0) throw new Error("'stops' precisa ter pelo menos uma parada");
    this.stops = [];
    this.warnings = [];
    const ids = new Set();
    rawStops.forEach((st, i) => {
      if (!isObj(st)) throw new Error(`stops[${i}] deve ser um objeto`);
      const sid = st.id;
      if (typeof sid !== "string" || !sid.trim()) throw new Error(`stops[${i}] sem 'id'`);
      if (ids.has(sid)) throw new Error(`id de parada repetido: ${JSON.stringify(sid)}`);
      ids.add(sid);
      latlon(st.lat, st.lon, `parada ${sid}`);
      for (const k of ["dwell_s", "extra_s", "peak_extra_s", "approach_speed_kmh"]) {
        if (k in st && num(st[k], `parada ${sid}: ${k}`) < 0) throw new Error(`parada ${sid}: ${k} não pode ser negativo`);
      }
      const peak = "peak_windows" in st ? parseWindows(st.peak_windows) : this.peak;
      const [s, off] = this._projectGlobal(st.lat, st.lon);
      if (off > this.cfg.max_offroute_m) this.warnings.push(`parada ${sid} está a ${off.toFixed(0)} m do trajeto`);
      this.stops.push({ ...st, name: st.name || sid, s, offroute_m: Math.round(off * 10) / 10, _peak: peak });
    });
    this.stops.sort((x, y) => x.s - y.s);
  }

  // ---------- geometria ----------
  _toXY(lat, lon) {
    return [(lon - this.path[0][1]) * this.kx, (lat - this.lat0) * this.ky];
  }

  /** Para cada segmento: [distância ao segmento, s sobre a rota]. */
  _candidates(lat, lon) {
    const [px, py] = this._toXY(lat, lon);
    const out = [];
    for (let i = 0; i < this.xy.length - 1; i++) {
      const [ax, ay] = this.xy[i], [bx, by] = this.xy[i + 1];
      const dx = bx - ax, dy = by - ay;
      const seg2 = dx * dx + dy * dy;
      const t = seg2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / seg2));
      const qx = ax + t * dx, qy = ay + t * dy;
      out.push([Math.hypot(px - qx, py - qy), mod(this.cum[i] + t * Math.sqrt(seg2), this.length)]);
    }
    return out;
  }

  _projectGlobal(lat, lon) {
    const [d, s] = minBy(this._candidates(lat, lon), (c) => c);
    return [s, d];
  }

  /**
   * Projeta na rota. Usa a posição anterior (prevS) para desambiguar trechos que
   * passam perto um do outro (ida e volta pela mesma avenida).
   * maxAhead: quanto o ônibus pode ter andado desde o último ponto (m).
   * @returns {[number, number]} [s, distância à rota]
   */
  project(lat, lon, prevS = null, maxAhead = 400.0) {
    const cands = this._candidates(lat, lon);
    const [bestD, bestS] = minBy(cands, (c) => c);
    if (prevS === null || prevS === undefined) return [bestS, bestD];
    const lim = Math.max(bestD + 15, 35);
    const near = cands.filter(([d]) => d <= lim);
    const forward = (s) => {
      const f = mod(s - prevS, this.length);
      return f > this.length - 30 ? 0.0 : f; // pequeno recuo = ruído do GPS
    };
    // 1) escolhe o TRECHO: o candidato próximo que está logo "à frente" da última posição
    const [, , s0] = minBy(near.map(([d, s]) => [forward(s), d, s]), (c) => c);
    // 2) dentro desse trecho (até 60 m ao longo do trajeto) fica o ponto mais próximo do GPS.
    //    Sem isso, o fim do segmento vizinho (preso no vértice) ganharia e o s sairia até ~35 m atrás.
    const same = near.filter(([, s]) => {
      const ds = Math.abs(s - s0);
      return Math.min(ds, this.length - ds) <= 60;
    });
    const [d, s] = minBy(same, (c) => c);
    if (forward(s) <= Math.max(maxAhead, 400.0)) return [s, d];
    return [bestS, bestD];
  }

  aheadDist(sFrom, sTo) {
    return mod(sTo - sFrom, this.length);
  }

  // ---------- ETA ----------
  stopById(id) {
    return this.stops.find((st) => st.id === id);
  }

  publicStops() {
    return this.stops.map((st) => Object.fromEntries(Object.entries(st).filter(([k]) => !k.startsWith("_"))));
  }

  /** Tempo parado previsto numa parada (s). Críticas somam extra, e mais no pico. */
  stopDelay(st, minuteOfDay) {
    let delay = st.dwell_s ?? this.cfg.default_dwell_s;
    if (st.critical) {
      delay += st.extra_s ?? 30;
      if (inWindow(minuteOfDay, st._peak)) delay += st.peak_extra_s ?? 45;
    }
    return delay;
  }

  /**
   * ETA de um veículo até uma parada.
   * @param {{s:number|null, speed_kmh?:number, speed_ema_kmh?:number}} v estado do veículo
   * @param {string} stopId
   * @param {number} [nowMs] epoch em ms (padrão: agora)
   */
  eta(v, stopId, nowMs = Date.now()) {
    const minute = localMinuteOfDay(nowMs);
    const st = this.stopById(stopId);
    if (!st || v.s === null || v.s === undefined) return null;
    const s0 = v.s;
    const d = this.aheadDist(s0, st.s);
    if (d < 20 && (v.speed_kmh ?? 0) < 5) {
      return { stop_id: stopId, distance_m: 0, eta_s: 0, eta_min: 0, stops_before: [], status: "na parada" };
    }

    const cruise = this.cfg.cruise_speed_kmh;
    const vmin = this.cfg.min_speed_kmh;
    const cur = v.speed_ema_kmh ?? 0.0;

    // percorre os trechos entre paradas na ordem em que o ônibus vai passar; cada trecho usa a
    // velocidade calibrada (approach_speed_kmh da parada no fim dele) ou a média geral.
    // A velocidade atual só pesa no primeiro trecho, e só quando o ônibus está andando.
    const ordered = [...this.stops].sort((a, b) => this.aheadDist(s0, a.s) - this.aheadDist(s0, b.s));
    let t = 0.0, done = 0.0, first = true;
    const between = [];
    for (const o of ordered) {
      const dd = this.aheadDist(s0, o.s);
      if (o.id !== stopId && dd >= d) continue;
      const hist = o.approach_speed_kmh ?? cruise;
      const vk = first && cur > 5 ? 0.6 * hist + 0.4 * cur : hist;
      t += (dd - done) / (Math.max(vk, vmin) / 3.6);
      done = dd;
      first = false;
      if (o.id === stopId) break;
      if (dd > 15) { // a parada onde ele já está não conta
        t += this.stopDelay(o, minute);
        between.push(o.id);
      }
    }
    return {
      stop_id: stopId,
      distance_m: pyRound(d),
      eta_s: pyRound(t),
      eta_min: t >= 30 ? Math.max(1, pyRound(t / 60)) : 0,
      stops_before: between,
      status: "a caminho",
    };
  }
}

/** Menor elemento comparando arrays lexicograficamente (como min() de tuplas do Python). */
function minBy(arr, key) {
  let best = null, bestK = null;
  for (const item of arr) {
    const k = key(item);
    if (best === null || lexLess(k, bestK)) { best = item; bestK = k; }
  }
  return best;
}

function lexLess(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return true;
    if (a[i] > b[i]) return false;
  }
  return false;
}
