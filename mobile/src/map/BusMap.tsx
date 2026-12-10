// Mapa (OpenStreetMap via MapLibre): trajeto, paradas, ônibus e a posição do usuário.
import { Camera, GeoJSONSource, Layer, Map, Marker, type CameraRef } from "@maplibre/maplibre-react-native";
import React, { useEffect, useMemo, useRef } from "react";
import { StyleSheet, Text, View } from "react-native";
import { OSM_STYLE } from "../config";
import type { Coords } from "../location/locationStore";
import type { Route } from "../shared/eta";

export interface BusPoint { id: string; lat: number; lon: number; vstatus: string }
export interface FocusRequest { n: number; lat: number; lon: number; zoom?: number }

interface Props {
  route: Route;
  buses: BusPoint[];
  selectedStop: string;
  user: Coords | null;
  /** Mude `n` para mover a câmera até (lat, lon). */
  focus: FocusRequest | null;
  onSelectStop: (id: string) => void;
}

export function BusMap({ route, buses, selectedStop, user, focus, onSelectStop }: Props) {
  const camera = useRef<CameraRef>(null);

  const routeGeo = useMemo(() => ({
    type: "Feature" as const,
    properties: {},
    geometry: { type: "LineString" as const, coordinates: route.path.map(([lat, lon]) => [lon, lat]) },
  }), [route]);

  const stopsGeo = useMemo(() => ({
    type: "FeatureCollection" as const,
    features: route.stops.map((s) => ({
      type: "Feature" as const,
      properties: { id: s.id, name: s.name, critical: s.critical ? 1 : 0, selected: s.id === selectedStop ? 1 : 0 },
      geometry: { type: "Point" as const, coordinates: [s.lon, s.lat] },
    })),
  }), [route, selectedStop]);

  const userGeo = useMemo(() => ({
    type: "FeatureCollection" as const,
    features: user ? [{ type: "Feature" as const, properties: {}, geometry: { type: "Point" as const, coordinates: [user.lon, user.lat] } }] : [],
  }), [user]);

  const bounds = useMemo(() => {
    const lats = route.path.map((p) => p[0]), lons = route.path.map((p) => p[1]);
    return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)] as [number, number, number, number];
  }, [route]);

  useEffect(() => {
    if (focus) camera.current?.flyTo({ center: [focus.lon, focus.lat], zoom: focus.zoom ?? 16, duration: 800 });
  }, [focus]);

  return (
    <Map style={s.map} mapStyle={OSM_STYLE} logo={false} attribution compass={false}>
      <Camera ref={camera} initialViewState={{ bounds, padding: { top: 50, bottom: 60, left: 40, right: 40 } }} />

      <GeoJSONSource id="route" data={routeGeo}>
        <Layer id="route-line" type="line" style={{ lineColor: "#38bdf8", lineWidth: 4, lineOpacity: 0.85, lineCap: "round", lineJoin: "round" }} />
      </GeoJSONSource>

      <GeoJSONSource
        id="stops"
        data={stopsGeo}
        hitbox={{ top: 14, bottom: 14, left: 14, right: 14 }}
        onPress={(e) => {
          const id = e.nativeEvent.features[0]?.properties?.id;
          if (typeof id === "string") onSelectStop(id);
        }}
      >
        <Layer
          id="stops-circle"
          type="circle"
          style={{
            circleRadius: ["case", ["==", ["get", "selected"], 1], 11, 7],
            circleColor: ["case", ["==", ["get", "critical"], 1], "#f59e0b", "#e2e8f0"],
            circleStrokeColor: ["case", ["==", ["get", "selected"], 1], "#38bdf8", "#0f172a"],
            circleStrokeWidth: ["case", ["==", ["get", "selected"], 1], 4, 2],
          }}
        />
      </GeoJSONSource>

      <GeoJSONSource id="user" data={userGeo}>
        <Layer id="user-halo" type="circle" style={{ circleRadius: 14, circleColor: "#3b82f6", circleOpacity: 0.25 }} />
        <Layer id="user-dot" type="circle" style={{ circleRadius: 7, circleColor: "#3b82f6", circleStrokeColor: "#ffffff", circleStrokeWidth: 2 }} />
      </GeoJSONSource>

      {buses.map((b) => (
        <Marker key={b.id} id={b.id} lngLat={[b.lon, b.lat]}>
          <View style={[s.bus, (b.vstatus === "ok" || b.vstatus === "fora da rota") ? null : s.busDim]}>
            <Text style={s.busTxt}>🚌</Text>
          </View>
        </Marker>
      ))}
    </Map>
  );
}

const s = StyleSheet.create({
  map: { flex: 1 },
  bus: { padding: 2 },
  busDim: { opacity: 0.4 },
  busTxt: { fontSize: 30 },
});
