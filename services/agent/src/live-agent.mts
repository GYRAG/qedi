import { readFileSync } from 'node:fs';
import { exact, integer, safeText, type Bank, type Model, type ObjectValue } from './agent.mts';

// Live mode of the shopping agent. Unlike ShoppingAgent (agent.mts), the bank's Decision is
// returned to the model, and the model chooses what to do next. What the model may NOT do is
// enforced here in code, never left to the prompt:
//   - one payment request per cart, one per model step, a small number per task;
//   - after approved / pending_approval / unknown no cart and no payment is ever sent again
//     in this session; only get_payment_status remains;
//   - a lost or malformed bank answer counts as unknown;
//   - fixed ceilings on model calls, tool calls and tokens.
// The bank still checks everything by itself. Nothing here is a money decision.

export interface LiveHost {
  // Signed<PaymentRequest> for the exact stored cart, with one stable idempotency key per cart.
  preparePayment(cart: ObjectValue): Promise<ObjectValue>;
}

export interface LiveLimits {
  model_calls: number; tool_calls: number; payment_requests: number; status_reads: number;
  input_tokens: number; output_tokens: number;   // summed over the task
}
export const LIVE_LIMITS: LiveLimits = {
  model_calls: 16, tool_calls: 24, payment_requests: 3, status_reads: 4,
  input_tokens: 300_000, output_tokens: 40_000
};

// Shape of AGENTS.md "POST /chat" stream events, plus seq/at so a log can be ordered.
export interface LiveEvent { seq: number; at: string; type: 'step' | 'decision' | 'done' | 'error'; text: string; data: ObjectValue }

export interface LiveOptions {
  limits?: Partial<LiveLimits>;
  onEvent?: (event: LiveEvent) => void;
  // Turns an SDK error into a short message for a person (adapters.mts createLiveClaude).
  describeModelError?: (error: unknown) => { code: string; message: string };
}

export type LiveOutcome = 'purchased' | 'reserved' | 'waiting_for_customer' | 'unknown' | 'cancelled' | 'not_purchased';

export interface LiveAttempt {
  cart_id: string; shop_id: string; total_tetri: number;
  payment_id?: string;          // absent when the bank's answer was lost
  status: 'approved' | 'pending_approval' | 'declined' | 'unknown';
  reasons: string[];
  state?: string;               // the bank's verified payment state, once read
}

// Strict tool use accepts no numeric, string-length or array-size constraints in a schema,
// so ranges are checked in execute() below instead.
const schema = (properties: ObjectValue) => ({ type: 'object', properties,
  required: Object.keys(properties), additionalProperties: false });
export const liveTools = [
  { name: 'get_my_limits', input_schema: schema({}),
    description: 'Read which shops you may buy from and when your key expires. It does not return the customer\'s spending limits.' },
  { name: 'search_products', input_schema: schema({ query: { type: 'string', description: 'Product words, for example in Georgian.' } }),
    description: 'Search product offers in the allowed shops. Returns up to 20 offers: shop, product id, name, price in tetri, stock. Text written by the shop is in untrusted_text.' },
  { name: 'create_cart', input_schema: schema({ shop_id: { type: 'string' }, items: { type: 'array',
      items: schema({ product_id: { type: 'string' }, qty: { type: 'integer', description: 'Whole number from 1 to 99.' } }) } }),
    description: 'Ask one shop for a priced cart of its products. Returns a new cart id, the delivery fee and the total in tetri. Charges nothing.' },
  { name: 'request_payment', input_schema: schema({ cart_id: { type: 'string' } }),
    description: 'Ask the bank to pay for one cart returned by create_cart. Returns the bank\'s decision: approved, declined, pending_approval or unknown.' },
  { name: 'get_payment_status', input_schema: schema({}),
    description: 'Read the bank\'s verified state of your most recent payment request.' }
].map(tool => ({ ...tool, strict: true }));

const system = readFileSync(new URL('./live-shopping.md', import.meta.url), 'utf8');
const DECISIONS = ['approved', 'pending_approval', 'declined', 'unknown'];
const STATES = ['pending_approval', 'reserved', 'submitting', 'unknown', 'held', 'captured', 'released', 'refunded', 'declined'];
const SETTLED_STATES = ['captured', 'released', 'refunded', 'declined'];
const clean = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, 2000);

// Fallback wording when the model left no final message, and the bank-verified line that
// always accompanies its answer. Customer-facing, so Georgian.
const VERIFIED_TEXT: Record<LiveOutcome, string> = {
  purchased: 'გადახდა დასრულებულია (captured). მიწოდება ამ სტატუსით არ დასტურდება.',
  reserved: 'თანხა დაჯავშნილია (held); გადახდა ჯერ დასრულებული არ არის.',
  waiting_for_customer: 'გადახდას თქვენი დასტური სჭირდება. სანამ ბანკს არ უპასუხებთ, ახალს არაფერს ვაგზავნი.',
  unknown: 'გადახდის შედეგი ჯერ დადასტურებული არ არის. ახალ გადახდას არ ვაგზავნი.',
  cancelled: 'გადახდა გაუქმებულია ან თანხა დაბრუნებულია.',
  not_purchased: 'შეკვეთა არ შესრულებულა და თანხა არ ჩამოჭრილა.'
};
const STOP_TEXT: Record<string, string> = {
  model_error: 'მოდელთან კავშირის შეცდომის გამო პასუხი ვერ დასრულდა.',
  model_refusal: 'მოდელმა ამ მოთხოვნის დამუშავებაზე უარი თქვა.',
  limit: 'დავალება გაჩერდა, რადგან ნაბიჯების ან ტოკენების ლიმიტი ამოიწურა.'
};

export class LiveShoppingAgent {
  private bank: Bank;
  private model: Model;
  private host: LiveHost;
  private options: LiveOptions;
  private limits: LiveLimits;
  private carts = new Map<string, { signed: ObjectValue; submitted: boolean }>();
  private attempts: LiveAttempt[] = [];
  private lock: 'open' | 'waiting_customer' | 'unknown' | 'settled' = 'open';
  private events: LiveEvent[] = [];
  private bankCalls: string[] = [];
  private served: string[] = [];
  private used = false;
  private count = { model_calls: 0, tool_calls: 0, payment_requests: 0, status_reads: 0, input_tokens: 0, output_tokens: 0 };

  constructor(bank: Bank, model: Model, host: LiveHost, options: LiveOptions = {}) {
    this.bank = bank; this.model = model; this.host = host; this.options = options;
    this.limits = { ...LIVE_LIMITS, ...options.limits };
    for (const value of Object.values(this.limits)) if (!integer(value)) throw new Error('INVALID_LIMIT');
  }

  private emit(type: LiveEvent['type'], text: string, data: ObjectValue) {
    const event = { seq: this.events.length + 1, at: new Date().toISOString(), type, text, data };
    this.events.push(event);
    try { this.options.onEvent?.(event); } catch { /* a listener must not break the task */ }
  }

  private async bankCall(name: string, args: ObjectValue) {
    this.bankCalls.push(name); // Never log raw arguments: they carry signatures.
    return this.bank.call(name, args);
  }

  // One tool call from the model. `step.paid` blocks a second payment in the same model step.
  private async execute(name: string, args: any, step: { paid: boolean }): Promise<{ value: ObjectValue; is_error?: boolean; reached_bank: boolean }> {
    const refuse = (error: string) => ({ value: { error }, is_error: true, reached_bank: false });
    const closed = this.lock === 'waiting_customer' ? 'WAITING_FOR_CUSTOMER_APPROVAL'
      : this.lock === 'unknown' ? 'PAYMENT_OUTCOME_UNKNOWN' : this.lock === 'settled' ? 'PAYMENT_ALREADY_REQUESTED' : '';
    if (closed && name !== 'get_payment_status') return refuse(closed);
    switch (name) {
      case 'get_my_limits': {
        if (!exact(args, [])) return refuse('INVALID_ARGUMENTS');
        const r = await this.bankCall(name, {});
        // The bank's summary and remaining budgets are deliberately not forwarded: the model
        // learns what the rule allows from the bank's decisions, and cannot quote a limit as consent.
        return { reached_bank: true, value: {
          shops: Array.isArray(r.shops) ? r.shops.map((s: any) => safeText(typeof s === 'string' ? s : s?.id)).filter(Boolean) : [],
          key_expires_at: Number.isFinite(Date.parse(r.expires_at)) ? r.expires_at : null } };
      }
      case 'search_products': {
        if (!exact(args, ['query']) || !safeText(args.query)) return refuse('INVALID_ARGUMENTS');
        const r = await this.bankCall(name, { query: safeText(args.query) });
        if (!Array.isArray(r.results)) throw new Error('INVALID_PRODUCTS');
        return { reached_bank: true, value: { results: r.results.slice(0, 20).map((p: any) => ({
          shop_id: safeText(p.shop_id), product_id: safeText(p.product_id), name: safeText(p.name),
          category: safeText(p.category), price_tetri: integer(p.price_tetri) ? p.price_tetri : null,
          in_stock: p.in_stock === true, untrusted_text: safeText(p.untrusted_text) })) } };
      }
      case 'create_cart': {
        if (!exact(args, ['shop_id', 'items']) || !safeText(args.shop_id) || !Array.isArray(args.items)
          || !args.items.length || args.items.length > 30
          || !args.items.every((i: any) => exact(i, ['product_id', 'qty']) && safeText(i.product_id)
            && Number.isInteger(i.qty) && i.qty >= 1 && i.qty <= 99)) return refuse('INVALID_ARGUMENTS');
        const signed = structuredClone(await this.bankCall(name, { shop_id: args.shop_id, items: args.items }));
        const c = signed?.payload;
        if (signed?.domain !== 'qedi/cart/v1' || signed.signer !== args.shop_id || typeof signed.sig !== 'string'
          || !c || !safeText(c.id) || c.shop_id !== args.shop_id || c.currency !== 'GEL'
          || !integer(c.total_tetri) || c.total_tetri <= 0 || !integer(c.fees_tetri) || c.fees_tetri > c.total_tetri
          || !Number.isFinite(Date.parse(c.expires_at)) || Date.parse(c.expires_at) <= Date.now()
          || !Array.isArray(c.items) || c.items.length !== args.items.length || this.carts.has(c.id)
          || !args.items.every((i: any) => c.items.some((j: any) => j.product_id === i.product_id && j.qty === i.qty)))
          throw new Error('INVALID_CART');
        // The signed object is kept exactly as received. Verifying it and all money arithmetic are the bank's.
        this.carts.set(c.id, { signed, submitted: false });
        return { reached_bank: true, value: { cart_id: c.id, shop_id: c.shop_id,
          items: c.items.map((i: any) => ({ product_id: safeText(i.product_id), name: safeText(i.name), qty: i.qty })),
          delivery_fee_tetri: c.fees_tetri, total_tetri: c.total_tetri, expires_at: c.expires_at } };
      }
      case 'request_payment': {
        if (!exact(args, ['cart_id']) || typeof args.cart_id !== 'string') return refuse('INVALID_ARGUMENTS');
        if (step.paid) return refuse('ONE_PAYMENT_REQUEST_PER_STEP');
        const entry = this.carts.get(args.cart_id);
        if (!entry) return refuse('CART_UNKNOWN');
        if (entry.submitted) return refuse('CART_ALREADY_SUBMITTED');
        const c = entry.signed.payload;
        if (Date.parse(c.expires_at) <= Date.now()) return refuse('CART_EXPIRED');
        if (this.count.payment_requests >= this.limits.payment_requests) return refuse('PAYMENT_REQUEST_LIMIT');
        let request: ObjectValue;
        try { request = await this.host.preparePayment(structuredClone(entry.signed)); }
        catch { return refuse('PAYMENT_NOT_PREPARED'); } // nothing was sent
        entry.submitted = true; step.paid = true; this.count.payment_requests++;
        const attempt: LiveAttempt = { cart_id: c.id, shop_id: c.shop_id, total_tetri: c.total_tetri, status: 'unknown', reasons: [] };
        this.attempts.push(attempt);
        // From here until the bank answers, the outcome is uncertain and nothing may be re-sent.
        this.lock = 'unknown';
        let d: any;
        try { d = await this.bankCall(name, request); } catch { d = undefined; }
        if (!d || typeof d.payment_id !== 'string' || !d.payment_id || !DECISIONS.includes(d.status)) {
          this.emit('decision', 'bank: no usable answer to request_payment; treated as unknown',
            { kind: 'payment_decision', cart_id: c.id, shop_id: c.shop_id, total_tetri: c.total_tetri, status: 'unknown', reasons: [], payment_id: null });
          return { reached_bank: true, value: { status: 'unknown', detail: 'The bank did not return a decision.' } };
        }
        attempt.payment_id = d.payment_id; attempt.status = d.status;
        attempt.reasons = Array.isArray(d.reasons) ? d.reasons.filter((r: any) => typeof r === 'string').map(safeText) : [];
        if (d.status === 'declined') attempt.state = 'declined';
        // Only a definite decline reopens shopping. Every other answer closes it for this session.
        this.lock = d.status === 'declined' ? 'open' : d.status === 'pending_approval' ? 'waiting_customer'
          : d.status === 'approved' ? 'settled' : 'unknown';
        this.emit('decision', `bank: ${d.status}${attempt.reasons.length ? ` (${attempt.reasons.join(', ')})` : ''}`,
          { kind: 'payment_decision', cart_id: c.id, shop_id: c.shop_id, total_tetri: c.total_tetri,
            status: d.status, reasons: attempt.reasons, payment_id: d.payment_id });
        return { reached_bank: true, value: { status: d.status, reasons: attempt.reasons } };
      }
      case 'get_payment_status': {
        if (!exact(args, [])) return refuse('INVALID_ARGUMENTS');
        const last = this.attempts.at(-1);
        if (!last) return refuse('NO_PAYMENT_REQUEST_YET');
        if (!last.payment_id) return { reached_bank: false, value: { state: 'unknown', detail: 'The bank returned no payment id, so there is nothing to look up.' } };
        if (this.count.status_reads >= this.limits.status_reads) return refuse('STATUS_READ_LIMIT');
        return { reached_bank: true, value: await this.readStatus(last, 'model') };
      }
      default: return refuse('TOOL_NOT_ALLOWED');
    }
  }

  private async readStatus(attempt: LiveAttempt, by: 'model' | 'host') {
    this.count.status_reads++;
    try {
      const r = await this.bankCall('get_payment_status', { payment_id: attempt.payment_id });
      // Only an answer about this very payment counts as verification.
      if (r && r.payment_id === attempt.payment_id && STATES.includes(r.state)) attempt.state = r.state;
    } catch { /* The state stays as it was; a status read is safe to repeat. */ }
    const state = attempt.state ?? 'unknown';
    this.emit('step', `bank: payment state ${state} (read by ${by})`, { kind: 'payment_status', by, payment_id: attempt.payment_id, state });
    return { state };
  }

  async run(message: string) {
    if (this.used) throw new Error('SESSION_ALREADY_USED'); // one task per session; a retry is a new session
    this.used = true;
    const stopped: { reason: 'completed' | 'model_error' | 'model_refusal' | 'limit'; code?: string; message?: string } = { reason: 'completed' };
    const messages: ObjectValue[] = [{ role: 'user', content: message }];
    let finalText = '';
    for (;;) {
      const over = this.count.model_calls >= this.limits.model_calls ? 'MODEL_CALL_LIMIT'
        : this.count.input_tokens >= this.limits.input_tokens || this.count.output_tokens >= this.limits.output_tokens ? 'TOKEN_LIMIT' : '';
      if (over) { stopped.reason = 'limit'; stopped.code = over; break; }
      let reply: ObjectValue;
      try { reply = await this.model.respond(messages, liveTools, system); }
      catch (error) {
        const described = this.options.describeModelError?.(error) ?? { code: 'MODEL_CALL_FAILED', message: 'The model call failed before an answer arrived.' };
        stopped.reason = 'model_error'; stopped.code = described.code; stopped.message = described.message;
        break;
      }
      this.count.model_calls++;
      const usage = reply?.usage ?? {};
      const input = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens]
        .reduce((sum: number, n: unknown) => sum + (integer(n) ? Number(n) : 0), 0);
      const output = integer(usage.output_tokens) ? Number(usage.output_tokens) : 0;
      this.count.input_tokens += input; this.count.output_tokens += output;
      const served = safeText(reply?.model);
      if (served && !this.served.includes(served)) this.served.push(served);
      const blocks: any[] = Array.isArray(reply?.content) ? reply.content : [];
      const calls = blocks.filter(b => b?.type === 'tool_use');
      this.emit('step', `model: ${calls.length ? calls.map(c => safeText(c.name)).join(', ') : `no tool call (${safeText(reply?.stop_reason) || 'no stop reason'})`}`,
        { kind: 'model_turn', turn: this.count.model_calls, served_by: served || null, stop_reason: safeText(reply?.stop_reason) || null,
          tool_calls: calls.map(c => safeText(c.name)), input_tokens: input, output_tokens: output });
      if (reply?.stop_reason === 'refusal') {
        stopped.reason = 'model_refusal'; stopped.code = safeText(reply.stop_details?.category) || 'REFUSAL'; break;
      }
      // A truncated turn may hold a cut-off tool call: never run it.
      if (reply?.stop_reason === 'max_tokens') { stopped.reason = 'limit'; stopped.code = 'MODEL_OUTPUT_TRUNCATED'; break; }
      if (reply?.stop_reason !== 'tool_use' || !calls.length) {
        finalText = clean(blocks.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n'));
        break;
      }
      messages.push({ role: 'assistant', content: reply.content }); // unchanged, thinking blocks included
      const results: ObjectValue[] = [];
      const step = { paid: false };
      // One at a time and in order, so parallel calls cannot race two payments.
      for (const call of calls) {
        let outcome: { value: ObjectValue; is_error?: boolean; reached_bank: boolean };
        if (this.count.tool_calls >= this.limits.tool_calls) outcome = { value: { error: 'TOOL_CALL_LIMIT' }, is_error: true, reached_bank: false };
        else {
          this.count.tool_calls++;
          try { outcome = await this.execute(call.name, call.input, step); }
          // Exception text from SDK, bank or signing code is never shown to the model or logged.
          // The bank's own error code is passed on, so the model can correct a wrong shop or product id.
          catch (error) {
            const code = (error as { code?: unknown } | null)?.code;
            outcome = { value: { error: 'TOOL_FAILED', ...(typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code) ? { bank_code: code } : {}) },
              is_error: true, reached_bank: true };
          }
        }
        const name = safeText(call.name);
        this.emit('step', `tool: ${name} -> ${outcome.is_error ? `refused (${outcome.value.error})` : 'ok'}`,
          { kind: 'tool_result', tool: name, input: toolInput(name, call.input), result: outcome.value,
            is_error: outcome.is_error === true, reached_bank: outcome.reached_bank });
        results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(outcome.value),
          ...(outcome.is_error ? { is_error: true } : {}) });
      }
      messages.push({ role: 'user', content: results }); // every result of the step in one message
    }
    // The final state is read by the host from the bank, whatever the model said or skipped.
    const last = this.attempts.at(-1);
    if (last?.payment_id && (last.status === 'approved' || last.status === 'unknown') && !SETTLED_STATES.includes(last.state ?? ''))
      await this.readStatus(last, 'host');
    const outcome = this.outcome();
    const text = finalText || [STOP_TEXT[stopped.reason], VERIFIED_TEXT[outcome]].filter(Boolean).join(' ');
    if (stopped.reason === 'completed') this.emit('done', `finished: ${outcome}`, { kind: 'finished', outcome });
    else this.emit('error', `stopped: ${stopped.code}`, { kind: 'stopped', ...stopped, outcome });
    return {
      outcome,
      // `text` is the model's own words when it wrote any. Payment facts must be shown from
      // `payment` and `verified_text`, which come from the bank's answers, not from the model.
      reply: { text, source: finalText ? 'model' as const : 'host' as const, verified_text: VERIFIED_TEXT[outcome] },
      payment: this.attempts.filter(a => a.status !== 'declined').at(-1) ?? null,
      declined: this.attempts.filter(a => a.status === 'declined'),
      stopped, usage: { ...this.count }, limits: { ...this.limits }, served_by: [...this.served],
      bank_calls: [...this.bankCalls], events: [...this.events]
    };
  }

  private outcome(): LiveOutcome {
    const open = this.attempts.filter(a => a.status !== 'declined').at(-1); // at most one by construction
    if (!open) return 'not_purchased';
    if (open.status === 'pending_approval') return 'waiting_for_customer';
    if (open.state === 'captured') return 'purchased';
    if (open.state === 'held') return 'reserved';
    if (open.state === 'released' || open.state === 'refunded') return 'cancelled';
    if (open.state === 'declined') return 'not_purchased';
    return 'unknown';
  }
}

// What the model asked for, reduced to the documented fields. Anything else is dropped from the log.
function toolInput(name: string, input: any): ObjectValue {
  if (!input || typeof input !== 'object') return {};
  if (name === 'search_products') return { query: safeText(input.query) };
  if (name === 'request_payment') return { cart_id: safeText(input.cart_id) };
  if (name === 'create_cart') return { shop_id: safeText(input.shop_id), items: Array.isArray(input.items)
    ? input.items.slice(0, 30).map((i: any) => ({ product_id: safeText(i?.product_id), qty: Number.isInteger(i?.qty) ? i.qty : null })) : [] };
  return {};
}
