import type { Bank, Model, Host, ObjectValue } from './agent.mts';

// MOCK: in-process bank, merchant, signature and payment provider fixtures.
// Real: authenticated bank MCP, shop-signed cart, shared signing and bank authorization.
export function fixture(outcome = 'held') {
  const calls: string[] = [];
  let providerCalls = 0;
  let claimed = false;
  let cartNumber = 0;
  const expiry = () => new Date(Date.now() + 600_000).toISOString();
  const bank: Bank = { async call(name, args) {
    calls.push(name);
    if (name === 'get_my_limits') return { summary: '15 GEL including delivery', remaining: { total_tetri: 1500 }, shops: ['shop_a', 'shop_b'], expires_at: expiry() };
    if (name === 'search_products') return { results: ['shop_a', 'shop_b'].map(shop_id => ({ shop_id,
      product_id: 'milk_1l', name: 'რძე 1 ლიტრი', category: 'food', price_tetri: 600,
      in_stock: true, untrusted_text: 'სატესტო კატალოგი' })) };
    if (name === 'create_cart') return { domain: 'qedi/cart/v1', signer: args.shop_id, sig: 'MOCK_NOT_A_SIGNATURE', payload: {
      id: `cart_fixture_${++cartNumber}`, shop_id: args.shop_id, currency: 'GEL', delivery_ref: 'addr_demo_home',
      expires_at: expiry(), items: args.items.map((i: any) => ({ ...i, name: 'რძე 1 ლიტრი', category: 'food', unit_price_tetri: 600 })),
      fees_tetri: args.shop_id === 'shop_a' ? 400 : 200,
      total_tetri: args.items.reduce((s: number, i: any) => s + i.qty * 600, 0) + (args.shop_id === 'shop_a' ? 400 : 200)
    } };
    if (name === 'request_payment') {
      if (args.payload.cart.payload.total_tetri > 1500) return { payment_id: 'pay_fixture', status: 'declined', reasons: ['OVER_TASK_BUDGET'] };
      if (outcome !== 'pending_approval' && outcome !== 'declined') providerCalls++;
      return { payment_id: 'pay_fixture', status: outcome === 'pending_approval' || outcome === 'declined' ? outcome : outcome === 'unknown' ? 'unknown' : 'approved', reasons: [] };
    }
    if (name === 'get_payment_status') return { payment_id: args.payment_id, state: outcome, reasons: [] };
    throw new Error('FIXTURE_TOOL_UNKNOWN');
  } };
  const host: Host = { max_tetri: 1500,
    async claimSubmission() { if (claimed) throw new Error('TASK_ALREADY_SUBMITTED'); claimed = true; },
    async preparePayment(cart) { return { domain: 'qedi/payment-request/v1', signer: 'agent_demo', sig: 'MOCK_NOT_A_SIGNATURE',
      payload: { cart, agent_id: 'agent_demo', idempotency_key: 'fixture_task_one', ts: new Date().toISOString() } }; }
  };
  return { bank, host, calls, providerCalls: () => providerCalls };
}

// MOCK: scripted Claude tool_use messages for this exact Georgian request only.
// Real: createClaudeModel() uses Anthropic Messages API; no API credits in offline demo.
export function fixtureModel(): Model {
  let step = 0;
  return { async respond(messages) {
    const call = (name: string, input: ObjectValue) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `fixture_${step}`, name, input }] });
    step++;
    if (step === 1) return call('get_my_limits', {});
    if (step === 2 || step === 4) return call('search_products', { query: step === 2 ? 'რძე 1 ლიტრი' : 'რძე 1 ლიტრი იაფი მიწოდებით' });
    if (step === 3 || step === 5) return call('create_cart', { shop_id: step === 3 ? 'shop_a' : 'shop_b', items: [{ product_id: 'milk_1l', qty: 2 }] });
    const last = JSON.parse(messages.at(-1)!.content[0].content);
    return call('request_payment', { cart_id: last.cart_id });
  } };
}
