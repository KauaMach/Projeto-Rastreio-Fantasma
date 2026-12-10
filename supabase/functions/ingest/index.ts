import { createStore, createSupabase } from "../_shared/supabase-store.ts";
import { routeLoader } from "../_shared/route.ts";
import { handleIngest } from "./handler.ts";

const store = createStore(createSupabase());
const loadRoute = routeLoader(store);
const ingestKey = Deno.env.get("INGEST_KEY") ?? "";
// deno-lint-ignore no-explicit-any
const edge = (globalThis as any).EdgeRuntime;

Deno.serve((req) =>
  handleIngest(req, {
    store, loadRoute, ingestKey, fetch,
    background: edge?.waitUntil ? (p) => edge.waitUntil(p) : undefined,
  })
);
