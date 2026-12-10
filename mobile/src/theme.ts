// Mesma paleta do app web.
export const colors = {
  bg: "#0f172a",
  card: "#1e293b",
  border: "#334155",
  text: "#e2e8f0",
  muted: "#94a3b8",
  accent: "#38bdf8",
  ok: "#22c55e",
  warn: "#f59e0b",
  bad: "#ef4444",
  okBg: "#14532d",
  warnBg: "#78350f",
  badBg: "#7f1d1d",
  okText: "#bbf7d0",
  warnText: "#fde68a",
  badText: "#fecaca",
} as const;

export type Tone = "ok" | "warn" | "bad";
export const tone = (t: Tone) => ({
  ok: { bg: colors.okBg, fg: colors.okText },
  warn: { bg: colors.warnBg, fg: colors.warnText },
  bad: { bg: colors.badBg, fg: colors.badText },
}[t]);
