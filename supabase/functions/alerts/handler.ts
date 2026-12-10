// Alertas de chegada (o app Android pede "avise-me quando faltar N min").
//   POST    {push_token, stop_id, minutes 1–15}  -> {id}      (cria ou renova o alerta da parada)
//   GET     ?push_token=...                       -> {alerts}  (lista os ativos desse celular)
//   DELETE  ?id=...&push_token=...                -> {ok}
// O token do Expo funciona como "senha" do próprio celular: só quem o tem mexe nos seus alertas.
import { HttpError, errorResponse, json, preflight, readJson } from "../_shared/http.ts";
import type { Store } from "../_shared/types.ts";
import type { RouteLoader } from "../_shared/route.ts";

const TOKEN_RE = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{5,}\]$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_ALERTS_PER_TOKEN = 5;

export interface AlertsDeps {
  store: Store;
  loadRoute: RouteLoader;
}

function checkToken(t: unknown): string {
  if (typeof t !== "string" || !TOKEN_RE.test(t)) throw new HttpError(400, "push_token inválido");
  return t;
}

export async function handleAlerts(req: Request, deps: AlertsDeps): Promise<Response> {
  if (req.method === "OPTIONS") return preflight();
  try {
    const url = new URL(req.url);

    if (req.method === "GET") {
      const token = checkToken(url.searchParams.get("push_token"));
      return json({ alerts: await deps.store.listAlerts(token) });
    }

    if (req.method === "DELETE") {
      const token = checkToken(url.searchParams.get("push_token"));
      const id = url.searchParams.get("id") ?? "";
      if (!UUID_RE.test(id)) throw new HttpError(400, "id inválido");
      return json({ ok: await deps.store.deleteAlert(id, token) });
    }

    if (req.method !== "POST") throw new HttpError(405, "use GET, POST ou DELETE");
    const b = (await readJson(req, 10_000)) as Record<string, unknown>;
    if (b === null || typeof b !== "object" || Array.isArray(b)) throw new HttpError(400, "o corpo deve ser um objeto JSON");
    const token = checkToken(b.push_token);
    const minutes = b.minutes;
    if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 15) {
      throw new HttpError(400, "'minutes' deve ser um inteiro de 1 a 15");
    }
    if (typeof b.stop_id !== "string" || !(await deps.loadRoute()).stopById(b.stop_id)) {
      throw new HttpError(404, "parada não encontrada");
    }
    const mine = await deps.store.listAlerts(token);
    if (!mine.some((a) => a.stop_id === b.stop_id) && mine.length >= MAX_ALERTS_PER_TOKEN) {
      throw new HttpError(429, `máximo de ${MAX_ALERTS_PER_TOKEN} alertas ativos por celular`);
    }
    const id = await deps.store.upsertAlert({ push_token: token, stop_id: b.stop_id, minutes });
    return json({ ok: true, id });
  } catch (e) {
    return errorResponse(e);
  }
}
