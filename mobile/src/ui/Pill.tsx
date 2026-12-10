import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, tone, type Tone } from "../theme";

export function Pill({ text, kind }: { text: string; kind: Tone | "live" }) {
  const c = kind === "live" ? { bg: "#0c4a6e", fg: "#bae6fd" } : tone(kind);
  return (
    <View style={[s.pill, { backgroundColor: c.bg }]}>
      <Text style={[s.txt, { color: c.fg }]}>{text}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99, alignSelf: "flex-start" },
  txt: { fontSize: 11, fontWeight: "600", color: colors.text },
});
