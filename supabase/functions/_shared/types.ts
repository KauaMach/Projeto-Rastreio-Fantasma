// Tipos compartilhados pelas Edge Functions.
// Os handlers só conhecem a interface `Store`; a implementação com supabase-js fica em
// supabase-store.ts. Assim a lógica roda e é testada no Node sem Deno nem banco.

export type Row = Record<string, any>;

export interface AlertRow {
  id: string;
  push_token: string;
  stop_id: string;
  minutes: number;
  created_at?: string;
  expires_at: string | number | null;
  fired_at: string | number | null;
}

export interface Store {
  getRoute(): Promise<Row | null>;
  saveRoute(data: Row): Promise<void>;
  getVehicle(id: string): Promise<Row | null>;
  listVehicles(): Promise<Row[]>;
  saveVehicle(row: Row): Promise<void>;
  setVehicleS(id: string, s: number): Promise<void>;
  insertFixes(rows: Row[]): Promise<void>;
  /** Alertas ainda não disparados e não expirados. */
  pendingAlerts(): Promise<AlertRow[]>;
  /** Marca como disparado SE ainda não estava. true = este chamador "ganhou" e deve enviar o push. */
  claimAlert(id: string): Promise<boolean>;
  deleteAlertsByToken(token: string): Promise<void>;
  /** Alertas ativos (não disparados, não expirados) de um token. */
  listAlerts(token: string): Promise<AlertRow[]>;
  /** Cria o alerta, ou renova o existente do mesmo token+parada. Devolve o id. */
  upsertAlert(a: { push_token: string; stop_id: string; minutes: number }): Promise<string>;
  deleteAlert(id: string, token: string): Promise<boolean>;
  isAdmin(email: string): Promise<boolean>;
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
