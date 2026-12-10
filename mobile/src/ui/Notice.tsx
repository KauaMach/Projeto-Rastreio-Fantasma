import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { colors } from "../theme";

/** Tela cheia para estados "carregando", "erro" e "vazio". */
export function Notice({ text, loading }: { text?: string; loading?: boolean }) {
  return (
    <View style={s.box}>
      {loading ? <ActivityIndicator color={colors.accent} size="large" /> : null}
      {text ? <Text style={s.txt}>{text}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  box: { flex: 1, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center", padding: 24, gap: 14 },
  txt: { color: colors.muted, fontSize: 15, textAlign: "center" },
});
