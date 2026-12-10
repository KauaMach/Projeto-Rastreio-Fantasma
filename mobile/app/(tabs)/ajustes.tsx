import Constants from "expo-constants";
import { router } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SUPABASE_URL, isConfigured } from "../../src/config";
import { useLocation } from "../../src/location/locationStore";
import { supabase } from "../../src/lib/supabase";
import { cancelAlert, getPushToken, hasNotificationPermission, listAlerts } from "../../src/notifications/alerts";
import { useLive } from "../../src/realtime/liveStore";
import { useSettings } from "../../src/store/settings";
import { colors } from "../../src/theme";
import type { AlertRow } from "../../src/types";
import { CONN_LABEL } from "../../src/ui/connLabel";
import { Pill } from "../../src/ui/Pill";

export default function SettingsScreen() {
  const conn = useLive((s) => s.conn);
  const route = useLive((s) => s.route);
  const loc = useLocation();
  const favorite = useSettings((s) => s.favoriteStop);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [notif, setNotif] = useState<boolean | null>(null);
  const [test, setTest] = useState<string>("");

  const reload = useCallback(async () => {
    setNotif(await hasNotificationPermission());
    try { setAlerts(await listAlerts()); } catch { setAlerts([]); }
  }, []);
  useEffect(() => { reload(); }, [reload]);

  const testConnection = async () => {
    setTest("testando…");
    const t0 = Date.now();
    const { error } = await supabase.from("route").select("id").limit(1);
    setTest(error ? `❌ ${error.message}` : `✅ servidor respondeu em ${Date.now() - t0} ms`);
  };

  const enableNotifications = async () => {
    const r = await getPushToken();
    if (r.error) Alert.alert("Notificações", r.error);
    reload();
  };

  const c = CONN_LABEL[conn];
  const host = isConfigured ? SUPABASE_URL.replace("https://", "") : "não configurado";
  const stopName = (id: string) => route?.stopById(id)?.name ?? id;

  return (
    <ScrollView style={s.root} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <View style={s.card}>
        <Text style={s.h}>Conexão</Text>
        <View style={s.line}><Text style={s.k}>Tempo real</Text><Pill text={c.text} kind={c.kind} /></View>
        <View style={s.line}><Text style={s.k}>Servidor</Text><Text style={s.v}>{host}</Text></View>
        <Pressable style={s.btn} onPress={testConnection}><Text style={s.btnTxt}>Testar conexão</Text></Pressable>
        {test ? <Text style={s.v}>{test}</Text> : null}
      </View>

      <View style={s.card}>
        <Text style={s.h}>Permissões</Text>
        <View style={s.line}>
          <Text style={s.k}>Localização</Text>
          <Text style={s.v}>{loc.status === "granted" ? "liberada" : loc.status === "denied" ? "negada" : "não pedida"}</Text>
        </View>
        {loc.status !== "granted" ? (
          <Pressable style={s.btn} onPress={() => (loc.status === "denied" ? Linking.openSettings() : loc.enable())}>
            <Text style={s.btnTxt}>{loc.status === "denied" ? "Abrir configurações do Android" : "Usar minha localização"}</Text>
          </Pressable>
        ) : null}
        <View style={s.line}><Text style={s.k}>Notificações</Text><Text style={s.v}>{notif == null ? "…" : notif ? "liberadas" : "não liberadas"}</Text></View>
        {!notif ? <Pressable style={s.btn} onPress={enableNotifications}><Text style={s.btnTxt}>Ativar notificações</Text></Pressable> : null}
      </View>

      <View style={s.card}>
        <Text style={s.h}>Alertas ativos</Text>
        {alerts.length === 0 ? <Text style={s.v}>Nenhum. Crie um na tela de uma parada.</Text> : null}
        {alerts.map((a) => (
          <View key={a.id} style={s.line}>
            <Pressable style={{ flex: 1 }} onPress={() => router.push(`/parada/${a.stop_id}`)}>
              <Text style={s.k}>{stopName(a.stop_id)} · {a.minutes} min</Text>
            </Pressable>
            <Pressable onPress={async () => { try { await cancelAlert(a.id); } catch (e) { Alert.alert("Erro", (e as Error).message); } reload(); }}>
              <Text style={{ color: colors.bad, fontWeight: "700" }}>Cancelar</Text>
            </Pressable>
          </View>
        ))}
      </View>

      <View style={s.card}>
        <Text style={s.h}>Widget</Text>
        <Text style={s.v}>
          Segure a tela inicial do Android, escolha “Widgets” e adicione o “Fantasmão”. Ele mostra os minutos até a
          sua parada{favorite ? ` (${stopName(favorite)})` : " (escolha uma parada primeiro)"}. O Android atualiza o
          widget a cada ~30 min (e sempre que você abre o app), então ele não é em tempo real.
        </Text>
      </View>

      <View style={s.card}>
        <Text style={s.h}>Sobre</Text>
        <Text style={s.v}>Fantasmão UFPI v{Constants.expoConfig?.version} · Tópicos em Redes</Text>
        <Text style={s.v}>Mapa: © OpenStreetMap contributors</Text>
        <Pressable onPress={() => Linking.openURL("https://www.openstreetmap.org/copyright")}><Text style={{ color: colors.accent }}>Direitos do mapa</Text></Pressable>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, borderRadius: 14, padding: 16, gap: 10 },
  h: { color: colors.text, fontSize: 16, fontWeight: "700" },
  line: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  k: { color: colors.text, fontSize: 14 },
  v: { color: colors.muted, fontSize: 13, flexShrink: 1 },
  btn: { backgroundColor: colors.bg, borderRadius: 10, padding: 11, alignItems: "center", borderWidth: 1, borderColor: colors.border },
  btnTxt: { color: colors.text, fontWeight: "600", fontSize: 13 },
});
