// Thin client for the bank (/api → :4000) and the shopping agent (/agent → :4200). Money is integer tetri.
export const lari = (t: number) => `${(t / 100).toFixed(2)} ₾`;

export interface CartItem { product_id: string; name: string; qty: number; unit_price_tetri: number; category: string }
export interface CartView { id: string; items: CartItem[]; fees_tetri: number; total_tetri: number; delivery_slot?: { id: string; label?: string } }
export interface Rule {
  id?: string; customer_id: string; funding: { masked: string }; period?: { kind: string; budget_tetri: number };
  per_order_max_tetri?: number; categories: string[]; shops: string[]; expires_at: string; over_limit: "ask" | "decline";
}
export interface RuleRow { rule: Rule; key_id: string; key_status: "active" | "revoked"; summary: string; spent_tetri: number; remaining: { period_tetri?: number; per_order_tetri?: number } }
export interface ApprovalRow { id: string; payment_id: string; cart: CartView; amount_tetri: number; reasons: string[]; expires_at: string; rule_summary: string; per_order_max_tetri: number | null; shop_name: string }
export interface PaymentRow {
  payment_id: string; state: string; reasons: string[]; amount_tetri: number; created_at: string; approval_id?: string;
  cart: CartView; receipts: { id: string; seq: number; state: string; at: string; tbc_pay_id?: string }[]; rail: string;
}
export type Draft = { rule: Rule; summary: string; rule_hash: string } | { needs_clarification: string };

async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error?.message ?? `HTTP ${r.status}`);
  return data as T;
}

export const api = {
  draft: (text: string) => call<Draft>("/api/rules/draft", { text }),
  rules: () => call<RuleRow[]>("/api/rules"),
  approvals: () => call<ApprovalRow[]>("/api/approvals"),
  payments: () => call<PaymentRow[]>("/api/payments"),
  answer: (id: string, approve: boolean) => call<{ status: string; reasons: string[] }>(`/api/approvals/${id}`, { approve }),
  revoke: (keyId: string) => call<{ ok: boolean }>(`/api/keys/${keyId}/revoke`, {}),
  verify: (receiptId: string) => call<{ ok: boolean; signature: string; seal?: string; explorer?: string; root?: string }>(`/api/receipts/${receiptId}/verify`),

  /** Confirm a rule: the bank issues a key for OUR agent's public key, and we hand the secret straight to the agent. */
  async confirmRule(rule: Rule) {
    const id = await call<{ agent_id: string; public_key: string }>("/agent/identity");
    const r = await call<{ rule_id: string; key_id: string; secret: string; summary: string }>("/api/rules", {
      rule, agent_id: id.agent_id, agent_public_key: id.public_key,
    });
    await call("/agent/key", { key_id: r.key_id, secret: r.secret });   // the secret never shows in the UI
    return r;
  },
};

export interface AgentEvent { type: "step" | "decision" | "done" | "error"; text: string; data?: Record<string, unknown> }

/** POST /agent/chat and read the SSE stream event by event. */
export async function chat(message: string, onEvent: (e: AgentEvent) => void) {
  const r = await fetch("/agent/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }) });
  if (!r.ok || !r.body) { onEvent({ type: "error", text: `აგენტი არ პასუხობს (HTTP ${r.status})` }); return; }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      const line = chunk.split("\n").find((l) => l.startsWith("data: "));
      if (line) onEvent(JSON.parse(line.slice(6)));
    }
  }
}

export const REASON_KA: Record<string, string> = {
  OVER_PER_ORDER: "ერთ შეკვეთაზე ლიმიტს აჭარბებს",
  OVER_PERIOD_BUDGET: "თვის ბიუჯეტს აჭარბებს",
  OVER_TASK_BUDGET: "დავალების ბიუჯეტს აჭარბებს",
  OVER_CATEGORY_BUDGET: "კატეგორიის ბიუჯეტს აჭარბებს",
  OVER_TOTAL_BUDGET: "საერთო ბიუჯეტს აჭარბებს",
  SHOP_NOT_ALLOWED: "მაღაზია წესში არ არის",
  CATEGORY_NOT_ALLOWED: "კატეგორია წესში არ არის",
  CUSTOMER_DECLINED: "თქვენ უარი თქვით",
  KEY_REVOKED: "აგენტის გასაღები გაუქმებულია",
  KEY_UNKNOWN: "უცნობი გასაღები",
  KEY_EXPIRED: "წესს ვადა გაუვიდა",
  BAD_CART_SIGNATURE: "კალათა მაღაზიის ხელმოწერას არ ემთხვევა",
  BAD_AGENT_SIGNATURE: "აგენტის ხელმოწერა არასწორია",
  AMOUNT_MISMATCH: "თანხა კალათას არ ემთხვევა",
  CART_EXPIRED: "კალათას ვადა გაუვიდა",
  CART_ALREADY_USED: "კალათა უკვე გამოყენებულია",
  DELIVERY_MISMATCH: "მიწოდების მისამართი არ ემთხვევა",
  SHOP_FLAGGED: "მაღაზია მონიშნულია",
  PAYMENT_DECLINED: "გადახდა უარყოფილია",
  STALE_REQUEST: "მოთხოვნა ძველია",
  INVALID_CART: "კალათა არასწორია",
  IDEMPOTENCY_CONFLICT: "იგივე მოთხოვნა სხვა შინაარსით",
  APPROVAL_PENDING: "დადასტურებას ელოდება",
  INTERNAL: "შიდა შეცდომა",
};
export const reasonKa = (c: string) => REASON_KA[c] ?? c;

export const STATE_KA: Record<string, string> = {
  pending_approval: "ელოდება დადასტურებას", held: "თანხა დაბლოკილია", captured: "ჩამოჭრილია",
  released: "განბლოკილია", refunded: "დაბრუნებულია", declined: "უარყოფილია",
};
export const CATEGORY_KA: Record<string, string> = { food: "საკვები", household: "საოჯახო", pharmacy: "აფთიაქი", electronics: "ელექტრონიკა", other: "სხვა" };
