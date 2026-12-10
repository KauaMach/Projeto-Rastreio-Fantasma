import { Stack, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { cancelAlert, createAlert, listAlerts } from "../../src/notifications/alerts";
import { useDerived } from "../../src/realtime/useDerived";
import { bestForStop, statusTone } from "../../src/shared/view";
import { useSettings } from "../../src/store/settings";
import { colors } from "../../src/theme";
import type { AlertRow } from "../../src/types";
import { Notice } from "../../src/ui/Notice";
import { Pill } from "../../src/ui/Pill";

export default function StopScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { route, vs, ready } = useDerived();
  const favorite = useSettings((s) => s.favoriteStop);
  const setFavorite = useSettings((s) => s.setFavoriteStop);
  const minutes = useSettings((s) => s.alertMinutes);
  const setMinutes = useSettings((s) => s.setAlertMinutes);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [busy, setBusy] = useState(false);

  const stop = route?.stopById(id);
  const best = useMemo(() => (stop ? bestForStop(vs, stop.id) : null), [vs, stop]);
  const mine = alerts.find((a) => a.stop_id === id);

  const load = useCallback(async () => {
    try { setAlerts(await listAlerts()); } catch { /* sem conexão: segue sem a lista */ }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!ready) return <Notice loading text="Carregando…" />;
  if (!route || !stop) return <Notice text="Parada não encontrada." />;

  const toggleAlert = async () => {
    setBusy(true);
    try {
      if (mine) await cancelAlert(mine.id);
      else await createAlert(stop.id, minutes);
      await load();
    } catch (e) {
      Alert.alert("Não deu certo", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const e = best?.e;
  return (
    <ScrollView style={s.root} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <Stack.Screen options={{ title: stop.name }} />

      <View style={s.card}>
        <Text style={s.big}>
          {!e ? "--" : e.status === "na parada" ? "🚏" : e.eta_min === 0 ? "<1" : e.eta_min}
          <Text style={s.unit}>{!e ? "  sem previsão" : e.status === "na parada" ? "  está na parada" : "  min"}</Text>
        </Text>
        {e && e.status !== "na parada" ? (
          <Text style={s.sub}>a {e.distance_m} m · {e.stops_before.length} parada(s) antes</Text>
        ) : null}
        {best ? <Pill text={best.v.vstatus} kind={statusTone(best.v.vstatus)} /> : <Pill text="nenhum veículo transmitindo" kind="bad" />}
        {stop.critical ? <Text style={s.warn}>⚠ Parada de alto fluxo: o circular costuma demorar mais aqui.</Text> : null}
      </View>

      <View style={s.card}>
        <Text style={s.h}>🔔 Alerta de chegada</Text>
        <Text style={s.sub}>Você recebe uma notificação quando o circular estiver a poucos minutos desta parada, mesmo com o app fechado.</Text>
        <View style={s.stepper}>
          <Pressable style={s.step} onPress={() => setMinutes(minutes - 1)} disabled={!!mine}><Text style={s.stepTxt}>−</Text></Pressable>
          <Text style={s.minutes}>{mine ? mine.minutes : minutes} min</Text>
          <Pressable style={s.step} onPress={() => setMinutes(minutes + 1)} disabled={!!mine}><Text style={s.stepTxt}>+</Text></Pressable>
        </View>
        <Pressable style={[s.cta, mine && s.ctaOff, busy && { opacity: 0.5 }]} onPress={toggleAlert} disabled={busy}>
          <Text style={s.ctaTxt}>{mine ? "Cancelar alerta" : `Avisar-me quando faltar ${minutes} min`}</Text>
        </Pressable>
        {mine ? <Text style={s.sub}>Alerta ativo por até 2 horas; dispara uma vez.</Text> : null}
      </View>

      <Pressable style={s.card} onPress={() => setFavorite(stop.id)}>
        <Text style={s.h}>{favorite === stop.id ? "★ Esta é a sua parada" : "☆ Usar como minha parada"}</Text>
        <Text style={s.sub}>A parada escolhida aparece no mapa e no widget da tela inicial.</Text>
      </Pressable>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, borderRadius: 14, padding: 16, gap: 8 },
  big: { color: colors.accent, fontSize: 52, fontWeight: "800" },
  unit: { color: colors.muted, fontSize: 16, fontWeight: "400" },
  h: { color: colors.text, fontSize: 16, fontWeight: "700" },
  sub: { color: colors.muted, fontSize: 13 },
  warn: { color: colors.warn, fontSize: 13 },
  stepper: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 18 },
  step: { backgroundColor: colors.bg, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border },
  stepTxt: { color: colors.text, fontSize: 22, fontWeight: "700" },
  minutes: { color: colors.text, fontSize: 22, fontWeight: "700", minWidth: 80, textAlign: "center" },
  cta: { backgroundColor: colors.accent, borderRadius: 12, padding: 14, alignItems: "center" },
  ctaOff: { backgroundColor: colors.badBg },
  ctaTxt: { color: "#0f172a", fontSize: 15, fontWeight: "700" },
});
