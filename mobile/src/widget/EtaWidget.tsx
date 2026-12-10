import React from "react";
import { FlexWidget, TextWidget } from "react-native-android-widget";

export interface EtaWidgetProps {
  stopName: string;
  /** texto grande: "5", "<1", "agora" ou "--" */
  big: string;
  /** texto pequeno ao lado do número: "min" */
  unit: string;
  /** linha de baixo: estado/atualização */
  footer: string;
}

export function EtaWidget({ stopName, big, unit, footer }: EtaWidgetProps) {
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{
        height: "match_parent",
        width: "match_parent",
        backgroundColor: "#1e293b",
        borderRadius: 18,
        padding: 12,
        justifyContent: "space-between",
      }}
    >
      <TextWidget text={`👻 ${stopName}`} maxLines={1} truncate="END" style={{ fontSize: 13, color: "#94a3b8" }} />
      <FlexWidget style={{ flexDirection: "row", alignItems: "center" }}>
        <TextWidget text={big} style={{ fontSize: 40, fontWeight: "bold", color: "#38bdf8" }} />
        <TextWidget text={` ${unit}`} style={{ fontSize: 16, color: "#e2e8f0" }} />
      </FlexWidget>
      <TextWidget text={footer} maxLines={1} truncate="END" style={{ fontSize: 11, color: "#94a3b8" }} />
    </FlexWidget>
  );
}
