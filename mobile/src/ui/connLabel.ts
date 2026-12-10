import type { Conn } from "../realtime/liveStore";

export const CONN_LABEL: Record<Conn, { text: string; kind: "ok" | "warn" | "bad" | "live" }> = {
  live: { text: "ao vivo", kind: "ok" },
  connecting: { text: "conectando…", kind: "live" },
  reconnecting: { text: "reconectando…", kind: "warn" },
  offline: { text: "offline", kind: "bad" },
  paused: { text: "em pausa", kind: "live" },
};
