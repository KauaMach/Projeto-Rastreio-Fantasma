import { router } from "expo-router";
import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { isConfigured } from "../../src/config";
import { useLocation } from "../../src/location/locationStore";
import { BusMap, type FocusRequest } from "../../src/map/BusMap";
import { useDerived } from "../../src/realtime/useDerived";
import { bestForStop, nearestStop, statusTone } from "../../src/shared/view";
import { useSettings } from "../../src/store/settings";
import { colors } from "../../src/theme";
import { CONN_LABEL } from "../../src/ui/connLabel";
import { Notice } from "../../src/ui/Notice";
import { Pill } from "../../src/ui/Pill";

export default function MapScreen() {
  const { route, routeError, vs, ready, conn } = useDerived();
  const favorite = useSettings((s) => s.favoriteStop);
  const setFavorite = useSettings((s) => s.setFavoriteStop);
  const loc = useLocation();
  const [focus, setFocus] = useState<FocusRequest | null>(null);

  const selected = route ? (route.stops.find((s) => s.id === favorite) ?? route.stops[0]) : null;
  const best = useMemo(() => (selected ? bestForStop(vs, selected.id) : null), [vs, selected]);
  const near = useMemo(
    () => (route && loc.coords ? nearestStop(route, loc.coords.lat, loc.coords.lon) : null),
    [route, loc.coords],
  );
  const buses = useMemo(
    () => vs.filter((v) => v.lat != null && v.lon != null).map((v) => ({ id: v.id, lat: v.lat as number, lon: v.lon as number, vstatus: v.vstatus })),
    [vs],
  );

  if (!isConfigured) return <Notice text="Configure EXPO_PUBLIC_SUPABASE_URL e EXPO_PUBLIC_SUPABASE_KEY (veja mobile/.env.example)." />;
  if (!ready) return <Notice loading text={conn === "offline" ? "Sem conexão com o servidor. Tentando de novo…" : "Carregando…"} />;
  if (!route || !selected) return <Notice text={routeError ?? "Rota indisponível."} />;

  const ref = best?.v ?? vs[0];
  const c = CONN_LABEL[conn];
  const goMe = async () => {
    const ok = loc.status === "granted" || (await loc.enable());
    const p = useLocation.getState().coords;
    if (ok && p) setFocus({ n: Date.now(), lat: p.lat, lon: p.lon, zoom: 17 });
  };

  return (
    <View style={s.root}>
      <BusMap route={route} buses={buses} selectedStop={selected.id} user={loc.coords} focus={focus} onSelectStop={setFavorite} />

      <View style={s.card}>
        <View style={s.head}>
          <Pressable style={{ flex: 1 }} onPress={() => router.push(`/parada/${selected.id}`)}>
            <Text style={s.stop} numberOfLines={1}>{selected.name}{selected.critical ? "  ⚠" : ""}</Text>
            <Text style={s.sub}>toque para ver detalhes e criar alerta</Text>
          </Pressable>
          <Pill text={c.text} kind={c.kind} />
        </View>

        <View style={s.row}>
          <View style={s.eta}>
            {!best ? (
              <Text style={s.etaTxt}>--</Text>
            ) : best.e.status === "na parada" ? (
              <Text style={s.etaTxt}>🚏</Text>
            ) : (
              <Text style={s.etaTxt}>{best.e.eta_min === 0 ? "<1" : best.e.eta_min}</Text>
            )}
            <Text style={s.etaUnit}>{!best ? "sem previsão" : best.e.status === "na parada" ? "está na parada" : `min · ${best.e.distance_m} m`}</Text>
          </View>
          <View style={{ flex: 1, gap: 6 }}>
            {ref ? (
              <>
                <Pill text={ref.vstatus} kind={statusTone(ref.vstatus)} />
                <Text style={s.sub}>
                  {ref.age == null ? "aguardando GPS com boa precisão" : `atualizado há ${ref.age}s`} · {Math.round(ref.speed_kmh ?? 0)} km/h
                </Text>
              </>
            ) : (
              <Pill text="nenhum veículo transmitindo" kind="bad" />
            )}
          </View>
        </View>

        {near && near.stop.id !== selected.id ? (
          <Pressable style={s.near} onPress={() => setFavorite(near.stop.id)}>
            <Text style={s.nearTxt}>📍 Parada mais próxima: <Text style={{ fontWeight: "700" }}>{near.stop.name}</Text> ({near.distance_m} m, ~{near.walk_min} min a pé). Toque para usar.</Text>
          </Pressable>
        ) : null}

        <View style={s.actions}>
          <Pressable style={s.btn} onPress={() => router.push(`/parada/${selected.id}`)}><Text style={s.btnTxt}>🔔 Avisar-me</Text></Pressable>
          <Pressable style={s.btn} onPress={goMe}><Text style={s.btnTxt}>{loc.status === "denied" ? "📍 Sem permissão" : "📍 Minha localização"}</Text></Pressable>
          {buses[0] ? (
            <Pressable style={s.btn} onPress={() => setFocus({ n: Date.now(), lat: buses[0].lat, lon: buses[0].lon, zoom: 16.5 })}><Text style={s.btnTxt}>🚌 Ônibus</Text></Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, padding: 14, gap: 10, borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  stop: { color: colors.text, fontSize: 17, fontWeight: "700" },
  sub: { color: colors.muted, fontSize: 12 },
  row: { flexDirection: "row", gap: 14, alignItems: "center" },
  eta: { minWidth: 110, alignItems: "center", backgroundColor: colors.bg, borderRadius: 12, padding: 8 },
  etaTxt: { color: colors.accent, fontSize: 36, fontWeight: "800", lineHeight: 40 },
  etaUnit: { color: colors.muted, fontSize: 11 },
  near: { backgroundColor: "#0c4a6e", borderRadius: 10, padding: 10 },
  nearTxt: { color: "#bae6fd", fontSize: 13 },
  actions: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  btn: { backgroundColor: colors.bg, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.border },
  btnTxt: { color: colors.text, fontSize: 13, fontWeight: "600" },
});
