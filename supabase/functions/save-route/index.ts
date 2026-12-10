import { createStore, createSupabase } from "../_shared/supabase-store.ts";
import { routeLoader } from "../_shared/route.ts";
import { handleSaveRoute } from "./handler.ts";

const sb = createSupabase();
const store = createStore(sb);
const loadRoute = routeLoader(store);

Deno.serve((req) =>
  handleSaveRoute(req, {
    store,
    invalidateRoute: () => loadRoute.invalidate(),
    // a chave anon também é um JWT válido, mas não pertence a nenhum usuário: getUser() falha para ela
    getUserEmail: async (jwt) => {
      const { data, error } = await sb.auth.getUser(jwt);
      return error ? null : (data.user?.email ?? null);
    },
  })
);
