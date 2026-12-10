// Implementação do Store com supabase-js (service_role: ignora RLS). Só roda no Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";
import type { AlertRow, Row, Store } from "./types.ts";

export function createSupabase() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY ausentes (o Supabase injeta sozinho)");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

type Sb = ReturnType<typeof createSupabase>;

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

const TWO_HOURS_MS = 2 * 3600 * 1000;

export function createStore(sb: Sb): Store {
  return {
    async getRoute() {
      const d = must(await sb.from("route").select("data").eq("id", 1).maybeSingle());
      return (d?.data as Row) ?? null;
    },
    async saveRoute(data) {
      must(await sb.from("route").upsert({ id: 1, data, updated_at: new Date().toISOString() }));
    },
    async getVehicle(id) {
      return must(await sb.from("vehicle_state").select("*").eq("id", id).maybeSingle()) as Row | null;
    },
    async listVehicles() {
      return (must(await sb.from("vehicle_state").select("*")) ?? []) as Row[];
    },
    async saveVehicle(row) {
      must(await sb.from("vehicle_state").upsert({ ...row, updated_at: new Date().toISOString() }));
    },
    async setVehicleS(id, s) {
      must(await sb.from("vehicle_state").update({ s }).eq("id", id));
    },
    async insertFixes(rows) {
      if (rows.length) must(await sb.from("fixes").insert(rows));
    },
    async pendingAlerts() {
      const r = await sb.from("alerts").select("*").is("fired_at", null).gt("expires_at", new Date().toISOString());
      return (must(r) ?? []) as AlertRow[];
    },
    async claimAlert(id) {
      const r = await sb.from("alerts").update({ fired_at: new Date().toISOString() })
        .eq("id", id).is("fired_at", null).select("id");
      return (must(r) ?? []).length > 0;
    },
    async deleteAlertsByToken(token) {
      must(await sb.from("alerts").delete().eq("push_token", token));
    },
    async listAlerts(token) {
      const r = await sb.from("alerts").select("*").eq("push_token", token)
        .is("fired_at", null).gt("expires_at", new Date().toISOString()).order("created_at");
      return (must(r) ?? []) as AlertRow[];
    },
    async upsertAlert(a) {
      const expires_at = new Date(Date.now() + TWO_HOURS_MS).toISOString();
      const existing = must(await sb.from("alerts").select("id").eq("push_token", a.push_token)
        .eq("stop_id", a.stop_id).is("fired_at", null).gt("expires_at", new Date().toISOString()).maybeSingle());
      if (existing) {
        must(await sb.from("alerts").update({ minutes: a.minutes, expires_at }).eq("id", existing.id));
        return existing.id as string;
      }
      // limpeza oportunista de alertas antigos
      await sb.from("alerts").delete().lt("expires_at", new Date(Date.now() - 24 * 3600 * 1000).toISOString());
      const row = must(await sb.from("alerts").insert({ ...a, expires_at }).select("id").single());
      if (!row) throw new Error("o banco não devolveu o id do alerta");
      return row.id as string;
    },
    async deleteAlert(id, token) {
      const r = await sb.from("alerts").delete().eq("id", id).eq("push_token", token).select("id");
      return (must(r) ?? []).length > 0;
    },
    async isAdmin(email) {
      const d = must(await sb.from("admins").select("email").eq("email", email.toLowerCase()).maybeSingle());
      return !!d;
    },
  };
}
