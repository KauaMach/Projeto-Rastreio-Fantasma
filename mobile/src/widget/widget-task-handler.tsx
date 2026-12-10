import type { WidgetTaskHandlerProps } from "react-native-android-widget";
import { renderEtaWidget } from "./build";

/** O Android chama isto ao adicionar, redimensionar, a cada atualização periódica e ao tocar no widget. */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  switch (props.widgetAction) {
    case "WIDGET_ADDED":
    case "WIDGET_UPDATE":
    case "WIDGET_RESIZED":
      props.renderWidget(await renderEtaWidget());
      break;
    default:
      break; // WIDGET_CLICK abre o app (clickAction="OPEN_APP"); WIDGET_DELETED não precisa de nada
  }
}
