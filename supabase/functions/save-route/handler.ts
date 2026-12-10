// Salva a rota (trajeto, paradas, tempos). Só para administradores.
//   POST  Authorization: Bearer <JWT do usuário logado>   corpo: o route.json
// Valida com a MESMA classe Route do app (shared/eta.js) antes de gravar.
import { Route } from "../_shared/eta.js";
import { HttpError, errorResponse, json, preflight, readJson } from "../_shared/http.ts";
import type { Store } from "../_shared/types.ts";

export interface SaveRouteDeps {
  store: Store;
  /** Devolve o e-mail do dono do JWT (ou null se não for um usuário logado). */
  getUserEmail: (jwt: string) => Promise<string | null>;
  invalidateRoute?: () => void;
}

export async function handleSaveRoute(req: Request, deps: SaveRouteDeps): Promise<Response> {
  if (req.method === "OPTIONS") return preflight();
  try {
    if (req.method !== "POST") throw new HttpError(405, "use POST");
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const email = jwt ? await deps.getUserEmail(jwt) : null;
    if (!email) throw new HttpError(401, "faça login como administrador");
    if (!(await deps.store.isAdmin(email))) throw new HttpError(403, "este usuário não é administrador");

    const data = (await readJson(req, 1_000_000)) as Record<string, any>;
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      throw new HttpError(400, "o corpo deve ser um objeto JSON");
    }
    // campos calculados que o editor pode ter devolvido
    delete data.length_m;
    delete data.warnings;
    if (Array.isArray(data.stops)) {
      for (const st of data.stops) {
        if (st && typeof st === "object") for (const k of ["s", "offroute_m", "_peak"]) delete st[k];
      }
    }
    let route: Route;
    try {
      route = new Route(data);
    } catch (e) {
      throw new HttpError(400, `rota inválida: ${(e as Error).message}`);
    }

    await deps.store.saveRoute(data);
    deps.invalidateRoute?.();
    // reprojeta os veículos na rota nova (o `s` antigo não vale mais)
    for (const v of await deps.store.listVehicles()) {
      if (v.lat !== null && v.lat !== undefined) await deps.store.setVehicleS(v.id, route.project(v.lat, v.lon)[0]);
    }
    return json({ ok: true, length_m: Math.round(route.length), warnings: route.warnings });
  } catch (e) {
    return errorResponse(e);
  }
}
