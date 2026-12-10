import { Tabs } from "expo-router";
import React from "react";
import { Text } from "react-native";
import { colors } from "../../src/theme";

const icon = (e: string) => () => <Text style={{ fontSize: 20 }}>{e}</Text>;

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Mapa", headerTitle: "👻 Fantasmão UFPI", tabBarIcon: icon("🗺️") }} />
      <Tabs.Screen name="paradas" options={{ title: "Paradas", tabBarIcon: icon("🚏") }} />
      <Tabs.Screen name="ajustes" options={{ title: "Ajustes", tabBarIcon: icon("⚙️") }} />
    </Tabs>
  );
}
