// Recebe o lote de posições do ESP32.
//   POST  X-API-Key: <INGEST_KEY>   corpo: {"id":"fantasmao-1","fixes":[{lat,lon,speed_kmh,sats,hdop,age_ms,ts}, ...]}
// Resposta: {"ok":true,"received":N,"rejected":{"hdop_alto":1}}  (mesmo formato do servidor FastAPI)
import { alertsToFire, buildPushMessage, processBatch, validatePayload } from "../_shared/ingest-core.js";
import { HttpError, errorResponse, json, preflight, readJson, safeEqual } from "../_shared/http.ts";
import type { Row, Store, FetchFn } from "../_shared/types.ts";
import type { RouteLoader } from "../_shared/route.ts";

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

/** Colunas de public.vehicle_state (o resto do estado é descartado antes do upsert). */
const STATE_COLS = ["id", "lat", "lon", "speed_kmh", "speed_ema_kmh", "course", "sats", "hdop",
  "ts", "rx", "s", "offroute_m", "jumps"];

export interface IngestDeps {
  store: Store;
  loadRoute: RouteLoader;
  ingestKey: string;
  fetch: FetchFn;
  /** epoch em segundos (injetável nos testes) */
  now?: () => number;
  /** Deixa o envio de push rodando depois da resposta (EdgeRuntime.waitUntil). Sem isso, aguarda. */
  background?: (p: Promise<unknown>) => void;
}

const pick = (o: Row, keys: string[]): Row => Object.fromEntries(keys.map((k) => [k, o[k] ?? null]));

export async function handleIngest(req: Request, deps: IngestDeps): Promise<Response> {
  if (req.method === "OPTIONS") return preflight();
  try {
    if (req.method !== "POST") throw new HttpError(405, "use POST");
    if (!deps.ingestKey) throw new HttpError(500, "INGEST_KEY não configurada (supabase secrets set INGEST_KEY=...)");
    if (!safeEqual(req.headers.get("x-api-key") ?? "", deps.ingestKey)) throw new HttpError(401, "chave inválida");

    const { id, fixes } = validatePayload(await readJson(req));
    if (fixes.length === 0) return json({ ok: true, received: 0, rejected: {} });

    const now = (deps.now ?? (() => Date.now() / 1000))();
    const route = await deps.loadRoute();
    const prev = await deps.store.getVehicle(id);
    const r = processBatch(id, prev, route, fixes, now);

    await deps.store.saveVehicle(pick(r.state, STATE_COLS));
    try {
      await deps.store.insertFixes(r.logRows);
    } catch (e) { // o histórico não pode derrubar o envio (o ESP32 reenviaria o lote)
      console.error("falha ao gravar histórico:", e);
    }

    if (r.accepted > 0) {
      const p = fireAlerts(deps, route, r.state, now).catch((e) => console.error("falha nos alertas:", e));
      if (deps.background) deps.background(p);
      else await p;
    }
    return json({ ok: true, received: fixes.length, rejected: r.rejected });
  } catch (e) {
    return errorResponse(e);
  }
}

async function fireAlerts(deps: IngestDeps, route: any, state: Row, now: number) {
  const due = alertsToFire(await deps.store.pendingAlerts(), route, state, now);
  const messages: Row[] = [];
  for (const { alert, eta } of due) {
    if (!(await deps.store.claimAlert(alert.id))) continue; // outra execução já pegou
    messages.push(buildPushMessage(alert, route.stopById(alert.stop_id)?.name ?? alert.stop_id, eta));
  }
  if (!messages.length) return;

  const res = await deps.fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(messages),
    signal: AbortSignal.timeout(5000),
  });
  const body = await res.json().catch(() => null);
  const tickets: Row[] = body?.data ?? [];
  for (let i = 0; i < tickets.length; i++) { // token inválido: apaga os alertas dele
    if (tickets[i]?.status === "error" && tickets[i]?.details?.error === "DeviceNotRegistered") {
      await deps.store.deleteAlertsByToken(messages[i].to);
    }
  }
}
