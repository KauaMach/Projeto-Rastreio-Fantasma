// Valores públicos do projeto Supabase (vêm de .env / eas.json: EXPO_PUBLIC_*).
export const SUPABASE_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
export const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY ?? "";

export const isConfigured =
  /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(SUPABASE_URL) &&
  SUPABASE_KEY.length > 10 &&
  !/COLE-AQUI|SEU-PROJETO/.test(SUPABASE_URL + SUPABASE_KEY);

/** Estilo de mapa raster com tiles do OpenStreetMap (grátis, sem chave). */
export const OSM_STYLE = {
  version: 8 as const,
  sources: {
    osm: {
      type: "raster" as const,
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [{ id: "osm", type: "raster" as const, source: "osm" }],
};
