// MOCK: scripted stand-ins for the model, for offline tests only. They are not Claude and make
// no network call. Real: Claude through claudeModel() in services/agent/src/adapters.mts.
// Live mode (run.mts) never imports this file: without a key it stops, it does not fall back here.
import type { Model, ObjectValue } from '../../services/agent/src/agent.mts';

export const MOCK_MODEL_ID = 'MOCK-scripted-model';

export interface MockSeen { value: ObjectValue; is_error: boolean }
export interface MockMove { calls?: { name: string; input: ObjectValue }[]; text?: string }
/** Gets the tool results of the previous step (null on the first turn) and answers with tool calls or a final text. */
export type MockPolicy = (seen: MockSeen[] | null, turn: number) => MockMove;

export function mockModel(policy: MockPolicy) {
  const trace: ObjectValue[] = [];
  let turn = 0, nextId = 0;
  const model: Model = { async respond(messages) {
    const last = messages.at(-1)!;
    const seen: MockSeen[] | null = typeof last.content === 'string' ? null
      : last.content.map((block: any) => ({ value: JSON.parse(block.content), is_error: block.is_error === true }));
    if (seen) trace.push({ saw: seen.map(s => s.value) });
    const move = policy(seen, ++turn);
    const calls = move.calls ?? [];
    for (const call of calls) trace.push({ called: call.name, input: call.input });
    return {
      model: MOCK_MODEL_ID, usage: { input_tokens: 100, output_tokens: 20 },
      stop_reason: calls.length ? 'tool_use' : 'end_turn',
      content: [
        ...(move.text ? [{ type: 'text', text: move.text }] : []),
        ...calls.map(call => ({ type: 'tool_use', id: `mock_call_${++nextId}`, name: call.name, input: call.input })),
      ],
    };
  } };
  return { model, trace, calls: () => trace.filter(t => t.called).map(t => String(t.called)) };
}

const WANTED: Record<string, number> = { 'rice-5kg': 1, 'olive-oil-1l': 1, 'coffee-500g': 2 };

/**
 * MOCK: a shopper that reacts to what the tools return, the way the live model is expected to.
 * It holds no shop id and no fixed order of calls: it takes the first shop in the search results
 * that sells everything and that the bank has not declined yet, and re-searches after a decline.
 */
export function reactiveShopper(): MockPolicy {
  const declinedShops = new Set<string>();
  let cartShop = '';
  let statusReads = 0;
  return seen => {
    if (!seen) return { calls: [{ name: 'get_my_limits', input: {} }] };
    const r = seen.at(-1)!.value;
    const search = { calls: [{ name: 'search_products', input: { query: 'ბრინჯი ზეითუნის ზეთი ყავა' } }] };
    if (Array.isArray(r.shops)) return search;
    if (Array.isArray(r.results)) {
      const shops: string[] = [...new Set<string>(r.results.map((p: any) => p.shop_id))];
      const shop = shops.find(id => !declinedShops.has(id)
        && Object.keys(WANTED).every(product => r.results.some((p: any) => p.shop_id === id && p.product_id === product)));
      if (!shop) return { text: 'სამწუხაროდ, თქვენს ლიმიტში ჩასატევი შეთავაზება ვერ ვიპოვე, ამიტომ არაფერი მიყიდია.' };
      cartShop = shop;
      return { calls: [{ name: 'create_cart', input: { shop_id: shop,
        items: Object.entries(WANTED).map(([product_id, qty]) => ({ product_id, qty })) } }] };
    }
    if (r.cart_id) return { calls: [{ name: 'request_payment', input: { cart_id: r.cart_id } }] };
    if (r.status === 'declined') { declinedShops.add(cartShop); return search; }
    if (r.status === 'pending_approval') return { text: 'შეკვეთა თქვენს ლიმიტს აღემატება. ბანკი თქვენს დასტურს ელოდება.' };
    if (r.status === 'approved' || r.status === 'unknown') return { calls: [{ name: 'get_payment_status', input: {} }] };
    if (r.state === 'unknown' && ++statusReads < 2) return { calls: [{ name: 'get_payment_status', input: {} }] };
    if (r.state === 'captured' || r.state === 'held') return { text: 'შეკვეთა გაფორმებულია, გადახდა ბანკმა დაადასტურა.' };
    if (r.state) return { text: 'გადახდის შედეგი ჯერ დადასტურებული არ არის. ახალს არაფერს ვაგზავნი.' };
    return { text: 'ვერ დავასრულე.' };
  };
}
