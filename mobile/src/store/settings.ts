import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** Chave do AsyncStorage: o widget (src/widget) lê a parada favorita daqui. */
export const SETTINGS_KEY = "fantasmao-settings";

interface Settings {
  /** Parada escolhida: aparece no mapa e no widget. */
  favoriteStop: string | null;
  /** Minutos de antecedência do alerta de chegada. */
  alertMinutes: number;
  setFavoriteStop: (id: string) => void;
  setAlertMinutes: (n: number) => void;
}

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      favoriteStop: null,
      alertMinutes: 3,
      setFavoriteStop: (id) => set({ favoriteStop: id }),
      setAlertMinutes: (n) => set({ alertMinutes: Math.min(15, Math.max(1, Math.round(n))) }),
    }),
    {
      name: SETTINGS_KEY,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ favoriteStop: s.favoriteStop, alertMinutes: s.alertMinutes }),
    },
  ),
);
