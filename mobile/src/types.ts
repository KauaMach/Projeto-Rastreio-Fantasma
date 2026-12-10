// Linha da tabela public.vehicle_state (o servidor grava; o app só lê).
export interface VehicleRow {
  id: string;
  lat: number | null;
  lon: number | null;
  speed_kmh: number | null;
  speed_ema_kmh: number;
  course: number | null;
  sats: number | null;
  hdop: number | null;
  ts: number;
  rx: number;
  s: number | null;
  offroute_m: number | null;
  jumps: number;
  updated_at: string;
}

export interface AlertRow {
  id: string;
  stop_id: string;
  minutes: number;
  expires_at: string;
}
