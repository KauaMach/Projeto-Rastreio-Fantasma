// Carrega a rota do banco com cache curto (instâncias "quentes" da função reaproveitam).
import { Route } from "./eta.js";
import { HttpError } from "./http.ts";
import type { Store } from "./types.ts";

export interface RouteLoader {
  (): Promise<Route>;
  invalidate(): void;
}

export function routeLoader(store: Store, ttlMs = 30_000, nowMs: () => number = Date.now): RouteLoader {
  let cached: { at: number; route: Route } | null = null;
  const load = (async () => {
    if (cached && nowMs() - cached.at < ttlMs) return cached.route;
    const data = await store.getRoute();
    if (!data) throw new HttpError(503, "rota não cadastrada: rode tools/push_route.py (veja docs/SUPABASE.md)");
    const route = new Route(data);
    cached = { at: nowMs(), route };
    return route;
  }) as RouteLoader;
  load.invalidate = () => { cached = null; };
  return load;
}
