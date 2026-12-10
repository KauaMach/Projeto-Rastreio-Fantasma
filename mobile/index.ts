// Ponto de entrada: o Expo Router sobe o app, e o Android usa o handler abaixo
// para desenhar/atualizar o widget da tela inicial (roda mesmo com o app fechado).
import "expo-router/entry";
import { registerWidgetTaskHandler } from "react-native-android-widget";
import { widgetTaskHandler } from "./src/widget/widget-task-handler";

registerWidgetTaskHandler(widgetTaskHandler);
