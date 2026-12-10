// Localização do usuário (opcional). Nunca pede permissão sozinho: só quando o usuário toca em "Usar minha localização".
import * as Location from "expo-location";
import { create } from "zustand";

export type LocStatus = "unknown" | "granted" | "denied";
export interface Coords { lat: number; lon: number; accuracy: number | null }

interface Loc {
  status: LocStatus;
  coords: Coords | null;
  /** Se já houver permissão, começa a acompanhar a posição (não pergunta nada). */
  init: () => Promise<void>;
  /** Pede permissão (se precisar) e acompanha a posição. Devolve true se liberou. */
  enable: () => Promise<boolean>;
}

let watcher: Location.LocationSubscription | null = null;

export const useLocation = create<Loc>((set) => {
  async function watch() {
    watcher?.remove();
    watcher = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.Balanced, distanceInterval: 15, timeInterval: 10_000 },
      (p) => set({ coords: { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy } }),
    );
  }
  return {
    status: "unknown",
    coords: null,
    async init() {
      const p = await Location.getForegroundPermissionsAsync();
      if (p.granted) { set({ status: "granted" }); await watch(); }
      else if (!p.canAskAgain) set({ status: "denied" });
    },
    async enable() {
      const p = await Location.requestForegroundPermissionsAsync();
      if (!p.granted) { set({ status: "denied" }); return false; }
      set({ status: "granted" });
      await watch();
      return true;
    },
  };
});
