// Shared shop state for serverless hosting. On Vercel several function instances can run at once, each with its own
// memory; without shared storage the demo panel (delivery switches, stock, orders) would only reach one of them.
// Uses Upstash Redis over REST when its env vars are present (Vercel → Storage → Upstash Redis sets them);
// otherwise state stays in memory, which is fine locally.
const URL_ = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY = process.env.SHOP_STATE_KEY ?? "qedi-tech-shop:state:v1";

export const sharedStateEnabled = Boolean(URL_ && TOKEN);

async function redis(cmd: (string | number)[]): Promise<unknown> {
  const r = await fetch(URL_!, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(cmd) });
  if (!r.ok) throw new Error(`state store HTTP ${r.status}`);
  return ((await r.json()) as { result: unknown }).result;
}

export async function loadState<T>(): Promise<T | null> {
  if (!sharedStateEnabled) return null;
  const raw = await redis(["GET", KEY]);
  return typeof raw === "string" ? (JSON.parse(raw) as T) : null;
}

export async function saveState(value: unknown): Promise<void> {
  if (!sharedStateEnabled) return;
  await redis(["SET", KEY, JSON.stringify(value)]);
}
