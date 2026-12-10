// Helpers HTTP das Edge Functions (CORS, JSON, erros, comparação de chave).

export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-api-key",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
};

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

export const preflight = () => new Response(null, { status: 204, headers: CORS });

/** Compara chaves em tempo constante (evita descobrir a chave pelo tempo de resposta). */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Lê o corpo JSON com limite de tamanho. */
export async function readJson(req: Request, maxBytes = 200_000): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new HttpError(413, "corpo grande demais");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "corpo grande demais");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "JSON inválido");
  }
}

/** Converte qualquer erro em resposta. ValidationError (de ingest-core) também tem `status`. */
export function errorResponse(e: unknown): Response {
  const status = (e as { status?: number })?.status;
  if (typeof status === "number" && status >= 400 && status < 600) {
    return json({ error: (e as Error).message }, status);
  }
  console.error("erro interno:", e);
  return json({ error: "erro interno", detail: String((e as Error)?.message ?? e).slice(0, 200) }, 500);
}
