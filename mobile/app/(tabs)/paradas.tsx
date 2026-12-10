import { router } from "expo-router";
import React, { useMemo } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { isConfigured } from "../../src/config";
import { useLocation } from "../../src/location/locationStore";
import { useDerived } from "../../src/realtime/useDerived";
import { fmtEta, nearestStop, stopsByPass } from "../../src/shared/view";
import { useSettings } from "../../src/store/settings";
import { colors } from "../../src/theme";
import { Notice } from "../../src/ui/Notice";

export default function StopsScreen() {
  const { route, routeError, vs, ready } = useDerived();
  const favorite = useSettings((s) => s.favoriteStop);
  const coords = useLocation((s) => s.coords);

  const ref = vs.find((v) => Object.keys(v.etas).length > 0);
  const isNear = (id: string) => (near && near.stop.id === id ? near : null);
  const stops = useMemo(() => (route ? stopsByPass(route, ref) : []), [route, ref]);
  const near = useMemo(() => (route && coords ? nearestStop(route, coords.lat, coords.lon) : null), [route, coords]);

  if (!isConfigured) return <Notice text="App sem configuração do servidor (veja mobile/.env.example)." />;
  if (!ready) return <Notice loading text="Carregando…" />;
  if (!route) return <Notice text={routeError ?? "Rota indisponível."} />;

  return (
    <FlatList
      style={s.list}
      data={stops}
      keyExtractor={(st) => st.id}
      ListHeaderComponent={<Text style={s.hint}>{ref ? "Na ordem em que o circular vai passar." : "Nenhum veículo transmitindo: sem previsão no momento."}</Text>}
      renderItem={({ item }) => (
        <Pressable style={s.row} onPress={() => router.push(`/parada/${item.id}`)}>
          <View style={{ flex: 1 }}>
            <Text style={[s.name, item.id === favorite && s.fav]} numberOfLines={1}>
              {item.id === favorite ? "★ " : ""}{item.name}
            </Text>
            <Text style={s.sub}>
              {[item.critical ? "alto fluxo" : "", isNear(item.id) ? `📍 a ${near!.distance_m} m de você (~${near!.walk_min} min a pé)` : ""].filter(Boolean).join(" · ")}
            </Text>
          </View>
          <Text style={s.eta}>{ref ? fmtEta(ref.etas[item.id]) : "--"}</Text>
        </Pressable>
      )}
    />
  );
}

const s = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.bg },
  hint: { color: colors.muted, fontSize: 13, padding: 16, paddingBottom: 8 },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 14, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  name: { color: colors.text, fontSize: 16 },
  fav: { color: colors.accent, fontWeight: "700" },
  sub: { color: colors.warn, fontSize: 12, marginTop: 2 },
  eta: { color: colors.text, fontSize: 16, fontWeight: "600" },
});
