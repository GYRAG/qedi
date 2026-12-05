import type { Model, ObjectValue } from '../services/agent/src/agent.mts';

// MOCK: reactive model fixture, not Claude inference. Real: claudeModel SDK adapter.
// It chooses from actual tool results; no quote creation or payment is called here.
export function replanningModel() {
  const trace: ObjectValue[] = [];
  let nextId = 0;
  const model: Model = { async respond(messages) {
    const last = messages.at(-1)!;
    const call = (name: string, input: ObjectValue) => {
      trace.push({ name, input });
      return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `fixture_call_${++nextId}`, name, input }] };
    };
    if (typeof last.content === 'string') return call('get_my_limits', {});
    const result = JSON.parse(last.content[0].content);
    if (result.error === 'OVER_TASK_BUDGET' && result.find_alternative) {
      trace.push({ received: result.error, reasons: result.reasons });
      return call('search_products', { query: 'ბრინჯი ზეთი ყავა უფასო მიწოდებით' });
    }
    if (result.expires_at) return call('search_products', { query: 'ბრინჯი ზეთი ყავა' });
    if (Array.isArray(result.results)) return call('create_cart', {
      shop_id: result.results[0].shop_id,
      items: result.results.map((p: any) => ({ product_id: p.product_id, qty: p.product_id === 'coffee-500g' ? 2 : 1 }))
    });
    if (result.cart_id) return call('request_payment', { cart_id: result.cart_id });
    return { stop_reason: 'end_turn', content: [] };
  } };
  return { model, trace };
}
