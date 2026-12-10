import fs from "node:fs";
import type { ExpoConfig } from "expo/config";

// google-services.json (Firebase, só para o push) é opcional: sem ele o app compila, mas sem notificações.
// No EAS, envie o arquivo como "file secret" e aponte GOOGLE_SERVICES_JSON para ele (veja docs/SUPABASE.md).
const googleServices = process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json";

const config: ExpoConfig = {
  name: "Fantasmão UFPI",
  slug: "fantasmao",
  scheme: "fantasmao",
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "dark",
  platforms: ["android"],
  android: {
    package: "br.ufpi.fantasmao",
    adaptiveIcon: {
      backgroundColor: "#0f172a",
      foregroundImage: "./assets/android-icon-foreground.png",
      backgroundImage: "./assets/android-icon-background.png",
      monochromeImage: "./assets/android-icon-monochrome.png",
    },
    permissions: ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "POST_NOTIFICATIONS"],
    predictiveBackGestureEnabled: false,
    ...(fs.existsSync(googleServices) ? { googleServicesFile: googleServices } : {}),
  },
  plugins: [
    "expo-router",
    "@maplibre/maplibre-react-native",
    ["expo-location", { locationWhenInUsePermission: "O Fantasmão usa sua localização para mostrar a parada mais próxima." }],
    ["expo-notifications", { color: "#38bdf8" }],
    [
      "react-native-android-widget",
      {
        widgets: [
          {
            name: "EtaWidget",
            label: "Fantasmão",
            description: "Minutos até o Fantasmão chegar na sua parada",
            minWidth: "180dp",
            minHeight: "110dp",
            targetCellWidth: 3,
            targetCellHeight: 2,
            resizeMode: "horizontal|vertical",
            updatePeriodMillis: 1800000, // o Android limita a 30 min; o app atualiza o widget quando está aberto
          },
        ],
      },
    ],
  ],
  extra: {
    // preenchido por `eas init` (veja docs/SUPABASE.md); necessário para o token de push
    eas: { projectId: process.env.EAS_PROJECT_ID },
  },
};

export default config;
