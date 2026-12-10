// Camada de dados do app web: rota + veículos via Supabase, com tempo real (Realtime).
//  - carrega tudo ao abrir, depois recebe cada atualização do banco na hora;
//  - fecha o canal quando a aba fica oculta (poupa a cota de mensagens do plano grátis) e recarrega ao voltar;
//  - se o tempo real cair, consulta o banco a cada 30 s até reconectar.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { Route } from "./eta.js";

export function isConfigured(url, key) {
  return /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url || "") && !!key && !/COLE-AQUI|SEU-PROJETO/.test(url + key);
}

export function createClientFor(url, key, opts = {}) {
  return createClient(url, key, { auth: { persistSession: false }, ...opts });
}

/**
 * @param {{url:string, key:string, onChange:(s:object)=>void, onConnection?:(c:string)=>void, pollMs?:number}} o
 * `state` = { route: Route|null, routeError: string|null, vehicles: Map<string, object>, ready: boolean }
 * Conexão: "connecting" | "live" | "reconnecting" | "offline"
 */
export function createLive({ url, key, onChange, onConnection, pollMs = 30000 }) {
  const sb = createClientFor(url, key, { realtime: { params: { eventsPerSecond: 10 } } });
  const state = { route: null, routeError: null, vehicles: new Map(), ready: false };
  let channel = null, pollTimer = null, conn = "connecting", started = false;

  const setConn = (c) => { if (c !== conn) { conn = c; onConnection?.(c); } };

  async function loadAll() {
    const [r, v] = await Promise.all([
      sb.from("route").select("data").eq("id", 1).maybeSingle(),
      sb.from("vehicle_state").select("*"),
    ]);
    if (r.error) throw r.error;
    if (v.error) throw v.error;
    state.routeError = null;
    try {
      state.route = r.data ? new Route(r.data.data) : null;
      if (!state.route) state.routeError = "A rota ainda não foi cadastrada (veja docs/SUPABASE.md, passo da rota).";
    } catch (e) {
      state.route = null;
      state.routeError = "Rota inválida no servidor: " + e.message;
    }
    state.vehicles = new Map(v.data.map((x) => [x.id, x]));
    state.ready = true;
    onChange(state);
  }

  const stopPoll = () => { clearInterval(pollTimer); pollTimer = null; };
  const startPoll = () => {
    if (pollTimer) return;
    pollTimer = setInterval(() => loadAll().then(() => { if (conn === "offline") setConn("reconnecting"); }, () => setConn("offline")), pollMs);
  };

  function subscribe() {
    if (channel) return;
    channel = sb.channel("fantasmao-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "vehicle_state" }, (p) => {
        if (p.eventType === "DELETE") state.vehicles.delete(p.old.id);
        else state.vehicles.set(p.new.id, p.new);
        onChange(state);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "route" }, () => loadAll().catch(() => {}))
      .subscribe((status) => {
        if (status === "SUBSCRIBED") { setConn("live"); stopPoll(); }
        else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) { setConn(state.ready ? "reconnecting" : "offline"); startPoll(); }
      });
  }

  async function start() {
    if (started) return;
    started = true;
    setConn("connecting");
    try { await loadAll(); } catch (e) { console.error(e); setConn("offline"); startPoll(); }
    subscribe();
  }

  function stop() {
    started = false;
    stopPoll();
    if (channel) { sb.removeChannel(channel); channel = null; }
  }

  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  return { start, stop, refresh: loadAll, state, client: sb };
}
