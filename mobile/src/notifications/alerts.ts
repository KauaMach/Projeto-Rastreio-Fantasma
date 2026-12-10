// Alertas de chegada: "avise-me quando o Fantasmão estiver a N minutos da minha parada".
// O celular só registra o pedido (função `alerts` no Supabase); quem decide e envia o push é o servidor,
// então funciona com o app FECHADO.
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { SUPABASE_KEY, SUPABASE_URL } from "../config";
import type { AlertRow } from "../types";

export const ALERT_CHANNEL = "chegada";

/** Chame uma vez ao abrir o app: mostra a notificação mesmo com o app aberto. */
export function setupNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

async function ensureChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(ALERT_CHANNEL, {
    name: "Chegada do Fantasmão",
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 150, 250],
    lightColor: "#38bdf8",
  });
}

export type TokenResult = { token: string; error?: undefined } | { token?: undefined; error: string };

let cachedToken: string | null = null;

/** Pede permissão de notificação e devolve o token de push do Expo. */
export async function getPushToken(): Promise<TokenResult> {
  if (cachedToken) return { token: cachedToken };
  if (!Device.isDevice) return { error: "Notificações só funcionam em um celular de verdade (não no emulador)." };
  await ensureChannel();
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
  if (!perm.granted) return { error: "Permissão de notificação negada. Ative nas configurações do Android." };

  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId
    ?? Constants.easConfig?.projectId;
  if (!projectId) return { error: "App sem projectId do EAS (veja docs/SUPABASE.md, passo do push)." };
  try {
    cachedToken = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    return { token: cachedToken };
  } catch (e) {
    return { error: "Não consegui registrar o celular para notificações (google-services.json no build?): " + (e as Error).message };
  }
}

export async function hasNotificationPermission(): Promise<boolean> {
  return (await Notifications.getPermissionsAsync()).granted;
}

// ---------------------------------------------------------------- API (função `alerts`)
async function call<T>(method: "GET" | "POST" | "DELETE", qs: string, body?: unknown): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/alerts${qs}`, {
    method,
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `erro ${res.status}`);
  return json as T;
}

export async function createAlert(stopId: string, minutes: number): Promise<string> {
  const t = await getPushToken();
  if (t.token === undefined) throw new Error(t.error);
  return (await call<{ id: string }>("POST", "", { push_token: t.token, stop_id: stopId, minutes })).id;
}

export async function listAlerts(): Promise<AlertRow[]> {
  const t = await getPushToken();
  if (t.token === undefined) return [];
  return (await call<{ alerts: AlertRow[] }>("GET", `?push_token=${encodeURIComponent(t.token)}`)).alerts;
}

export async function cancelAlert(id: string): Promise<void> {
  const t = await getPushToken();
  if (t.token === undefined) throw new Error(t.error);
  await call("DELETE", `?id=${encodeURIComponent(id)}&push_token=${encodeURIComponent(t.token)}`);
}
