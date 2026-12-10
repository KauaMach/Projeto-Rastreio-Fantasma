// Monta o widget: busca rota + veículo direto do banco (sem supabase-js, só fetch), calcula o ETA
// com o mesmo código do app (shared/) e escolhe o que mostrar. Roda também com o app fechado.
import AsyncStorage from "@react-native-async-storage/async-storage";
import React from "react";
import { requestWidgetUpdate } from "react-native-android-widget";
import { SUPABASE_KEY, SUPABASE_URL, isConfigured } from "../config";
import { Route } from "../shared/eta";
import { bestForStop, deriveVehicles } from "../shared/view";
import { SETTINGS_KEY } from "../store/settings";
import type { VehicleRow } from "../types";
import { EtaWidget, type EtaWidgetProps } from "./EtaWidget";

export const WIDGET_NAME = "EtaWidget";

async function rest<T>(path: string): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function favoriteStop(): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    return raw ? (JSON.parse(raw).state?.favoriteStop ?? null) : null;
  } catch {
    return null;
  }
}

const hhmm = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** Dados que o widget vai mostrar (separado do desenho para ficar testável). */
export async function loadWidgetProps(now = new Date()): Promise<EtaWidgetProps> {
  if (!isConfigured) return { stopName: "Fantasmão", big: "--", unit: "", footer: "Configure o app" };
  const stopId = await favoriteStop();
  try {
    const [routes, vehicles] = await Promise.all([
      rest<{ data: unknown }[]>("route?id=eq.1&select=data"),
      rest<VehicleRow[]>("vehicle_state?select=*"),
    ]);
    if (!routes[0]) return { stopName: "Fantasmão", big: "--", unit: "", footer: "Rota não cadastrada" };
    const route = new Route(routes[0].data as Record<string, unknown>);
    const stop = (stopId && route.stopById(stopId)) || route.stops[0];
    if (!stopId) return { stopName: stop.name, big: "--", unit: "", footer: "Escolha uma parada no app" };

    const vs = deriveVehicles(route, vehicles, now.getTime() / 1000);
    const best = bestForStop(vs, stop.id);
    const updated = `atualizado ${hhmm(now)}`;
    if (!best) return { stopName: stop.name, big: "--", unit: "", footer: `Sem previsão · ${updated}` };
    if (best.e.status === "na parada") return { stopName: stop.name, big: "agora", unit: "", footer: updated };
    return {
      stopName: stop.name,
      big: best.e.eta_min === 0 ? "<1" : String(best.e.eta_min),
      unit: "min",
      footer: updated,
    };
  } catch {
    return { stopName: "Fantasmão", big: "--", unit: "", footer: `Sem conexão · ${hhmm(now)}` };
  }
}

export async function renderEtaWidget() {
  return <EtaWidget {...(await loadWidgetProps())} />;
}

/** Pede ao Android para redesenhar o widget agora (o app chama quando abre ou a parada muda). */
export async function refreshWidget() {
  try {
    await requestWidgetUpdate({ widgetName: WIDGET_NAME, renderWidget: renderEtaWidget, widgetNotFound: () => {} });
  } catch (e) {
    console.warn("widget:", e);
  }
}
