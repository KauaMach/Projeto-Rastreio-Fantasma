import { createStore, createSupabase } from "../_shared/supabase-store.ts";
import { routeLoader } from "../_shared/route.ts";
import { handleAlerts } from "./handler.ts";

const store = createStore(createSupabase());
const loadRoute = routeLoader(store);

Deno.serve((req) => handleAlerts(req, { store, loadRoute }));
