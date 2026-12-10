// Estado em tempo real (rota + veículos) compartilhado por todas as telas.
//  - carrega tudo ao iniciar e depois recebe cada mudança do banco (Supabase Realtime);
//  - o canal é fechado com o app em segundo plano (poupa a cota do plano grátis);
//  - se o tempo real cair, consulta o banco a cada 30 s até reconectar.
import type { RealtimeChannel } from "@supabase/supabase-js";
import { create } from "zustand";
import { isConfigured } from "../config";
import { supabase } from "../lib/supabase";
import { Route } from "../shared/eta";
import type { VehicleRow } from "../types";

export type Conn = "connecting" | "live" | "reconnecting" | "offline" | "paused";

interface Live {
  route: Route | null;
  routeError: string | null;
  vehicles: Record<string, VehicleRow>;
  ready: boolean;
  conn: Conn;
  start: () => Promise<void>;
  stop: () => void;
  refresh: () => Promise<void>;
}

const POLL_MS = 30_000;
let channel: RealtimeChannel | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let started = false;

export const useLive = create<Live>((set, get) => {
  const setConn = (conn: Conn) => { if (get().conn !== conn) set({ conn }); };

  async function refresh() {
    const [r, v] = await Promise.all([
      supabase.from("route").select("data").eq("id", 1).maybeSingle(),
      supabase.from("vehicle_state").select("*"),
    ]);
    if (r.error) throw r.error;
    if (v.error) throw v.error;
    let route: Route | null = null;
    let routeError: string | null = null;
    try {
      route = r.data ? new Route(r.data.data) : null;
      if (!route) routeError = "A rota ainda não foi cadastrada no servidor.";
    } catch (e) {
      routeError = "Rota inválida no servidor: " + (e as Error).message;
    }
    const vehicles: Record<string, VehicleRow> = {};
    for (const row of (v.data ?? []) as VehicleRow[]) vehicles[row.id] = row;
    set({ route, routeError, vehicles, ready: true });
  }

  const stopPoll = () => { if (pollTimer) clearInterval(pollTimer); pollTimer = null; };
  const startPoll = () => {
    if (pollTimer) return;
    pollTimer = setInterval(() => {
      refresh().then(() => { if (get().conn === "offline") setConn("reconnecting"); }, () => setConn("offline"));
    }, POLL_MS);
  };

  function subscribe() {
    if (channel) return;
    channel = supabase.channel("fantasmao-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "vehicle_state" }, (p) => {
        const vehicles = { ...get().vehicles };
        if (p.eventType === "DELETE") delete vehicles[(p.old as { id: string }).id];
        else vehicles[(p.new as VehicleRow).id] = p.new as VehicleRow;
        set({ vehicles });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "route" }, () => { refresh().catch(() => {}); })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") { setConn("live"); stopPoll(); }
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setConn(get().ready ? "reconnecting" : "offline");
          startPoll();
        }
      });
  }

  return {
    route: null,
    routeError: null,
    vehicles: {},
    ready: false,
    conn: "connecting",
    refresh,
    async start() {
      if (started || !isConfigured) return;
      started = true;
      setConn("connecting");
      try { await refresh(); } catch (e) { console.warn("falha ao carregar:", e); setConn("offline"); startPoll(); }
      subscribe();
    },
    stop() {
      started = false;
      stopPoll();
      if (channel) { supabase.removeChannel(channel); channel = null; }
      setConn("paused");
    },
  };
});
