import * as Notifications from "expo-notifications";
import { Stack, router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect } from "react";
import { AppState } from "react-native";
import { useLocation } from "../src/location/locationStore";
import { setupNotifications } from "../src/notifications/alerts";
import { useLive } from "../src/realtime/liveStore";
import { useSettings } from "../src/store/settings";
import { colors } from "../src/theme";
import { refreshWidget } from "../src/widget/build";

setupNotifications();

export default function RootLayout() {
  // tempo real: liga ao abrir e quando volta para o app; desliga em segundo plano (poupa a cota do plano grátis)
  useEffect(() => {
    const live = useLive.getState();
    live.start();
    useLocation.getState().init();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") useLive.getState().start().then(refreshWidget);
      else useLive.getState().stop();
    });
    return () => { sub.remove(); useLive.getState().stop(); };
  }, []);

  // widget: redesenha quando chegam dados novos ou a parada muda (no máximo 1x por minuto)
  useEffect(() => {
    let last = 0;
    const maybe = () => { if (Date.now() - last > 60_000) { last = Date.now(); refreshWidget(); } };
    const offLive = useLive.subscribe(maybe);
    const offSettings = useSettings.subscribe((s, prev) => { if (s.favoriteStop !== prev.favoriteStop) { last = Date.now(); refreshWidget(); } });
    return () => { offLive(); offSettings(); };
  }, []);

  // tocar na notificação abre a parada
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    const stopId = response?.notification.request.content.data?.stop_id;
    if (typeof stopId === "string") router.push(`/parada/${stopId}`);
  }, [response]);

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.card },
          headerTintColor: colors.text,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="parada/[id]" options={{ title: "Parada" }} />
      </Stack>
    </>
  );
}
