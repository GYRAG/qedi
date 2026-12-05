// FIXTURE world for the live agent backend: two shops with a Georgian catalog, the existing
// fixture authorization core, the real PaymentEngine and TbcClient, and the loopback simulator.
// Nothing here decides a payment: limits, totals, reservations and replay protection stay in
// FixtureCore and PaymentEngine (services/bank/src/rails), which are imported unchanged.
// Real: the shop MCP services (owner A) and the bank service (owner B) from AGENTS.md section 5.
import { generateKeyPairSync } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { MOCK_SAVED_CARD, startMockTbc } from '../../services/bank/src/rails/mock-tbc.mts';
import { PaymentEngine } from '../../services/bank/src/rails/payment-engine.mts';
import { FixtureCore } from '../../services/bank/src/rails/fixtures/fixture-core.mts';
import { DEMO_ADDRESS, DEMO_CUSTOMER } from '../../services/bank/src/rails/fixtures/world.mts';
import { newId, sign } from '../../services/bank/src/rails/fixtures/fixture-shared.mts';
import type { Cart, CartItem, Category, Signed } from '../../services/bank/src/rails/fixtures/fixture-shared.mts';

interface Listing { product_id: string; name: string; category: Category; price_tetri: number; keywords: string[] }

// MOCK: catalog. The three demo products cost the same in both shops: 2400 + 3200 + 2 x 2000 = 9600.
const GOODS: Listing[] = [
  { product_id: 'rice-5kg', name: 'ბრინჯი 5 კგ', category: 'food', price_tetri: 2400, keywords: ['rice'] },
  { product_id: 'olive-oil-1l', name: 'ზეითუნის ზეთი 1 ლ', category: 'food', price_tetri: 3200, keywords: ['olive', 'oil'] },
  { product_id: 'coffee-500g', name: 'მოხალული ყავა 500 გ', category: 'food', price_tetri: 2000, keywords: ['coffee'] },
  { product_id: 'sugar-1kg', name: 'შაქარი 1 კგ', category: 'food', price_tetri: 330, keywords: ['sugar'] },
];
const SHOP_A_ONLY: Listing[] = [
  { product_id: 'pasta-500g', name: 'მაკარონი 500 გ', category: 'food', price_tetri: 280, keywords: ['pasta'] },
  { product_id: 'black-tea-100g', name: 'შავი ჩაი 100 გ', category: 'food', price_tetri: 600, keywords: ['tea'] },
];

/** FIXTURE shop: signs carts in the AGENTS.md Cart shape with an in-memory key. One delivery fee per shop. */
export class LiveShop {
  readonly id: string;
  readonly publicKey: KeyObject;
  readonly delivery_fee_tetri: number;
  readonly delivery_text: string;      // untrusted shop text, shown to the model as untrusted_text
  readonly listings: Listing[];
  private privateKey: KeyObject;

  constructor(id: string, delivery_fee_tetri: number, delivery_text: string, listings: Listing[]) {
    const pair = generateKeyPairSync('ed25519');
    this.id = id; this.publicKey = pair.publicKey; this.privateKey = pair.privateKey;
    this.delivery_fee_tetri = delivery_fee_tetri; this.delivery_text = delivery_text; this.listings = listings;
  }

  /** A new quote is always a new cart: new id, new expiry, new hash. */
  createCheckout(input: { items: { product_id: string; qty: number }[]; delivery_ref: string }): Signed<Cart> {
    const items: CartItem[] = input.items.map(({ product_id, qty }) => {
      const product = this.listings.find(p => p.product_id === product_id);
      if (!product) throw new Error('UNKNOWN_PRODUCT');
      return { product_id, name: product.name, category: product.category, qty, unit_price_tetri: product.price_tetri };
    });
    const goods = items.reduce((sum, item) => sum + item.qty * item.unit_price_tetri, 0);
    return sign('qedi/cart/v1', {
      id: newId('cart'), shop_id: this.id, items, fees_tetri: this.delivery_fee_tetri,
      total_tetri: goods + this.delivery_fee_tetri, currency: 'GEL', delivery_ref: input.delivery_ref,
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    }, this.id, this.privateKey);
  }
}

export interface LiveWorldOptions {
  /** false removes the shop with free delivery, so no offer fits the limit. Default true. */
  alternative?: boolean;
  per_order_max_tetri?: number;
  over_limit?: 'ask' | 'decline';
}

export async function createLiveWorld(options: LiveWorldOptions = {}) {
  const mock = await startMockTbc({});
  const db = new DatabaseSync(':memory:');
  const shops = [
    new LiveShop('shop_a', 800, 'მიწოდება დღესვე, 2 საათში. მიწოდების საფასური 8 ₾.', [...GOODS, ...SHOP_A_ONLY]),
    ...(options.alternative === false ? []
      : [new LiveShop('shop_b', 0, 'უფასო მიწოდება მეორე დღეს, 10:00–14:00 საათებში.', GOODS)]),
  ];
  const core = new FixtureCore(db, Object.fromEntries(shops.map(shop => [shop.id, shop.publicKey])));
  const engine = new PaymentEngine(db, mock.provider, core);
  const per_order_max_tetri = options.per_order_max_tetri ?? 10_000;
  const over_limit = options.over_limit ?? 'decline';
  const rule = core.createRule({
    customer_id: DEMO_CUSTOMER, per_order_max_tetri, over_limit, shops: shops.map(shop => shop.id),
    delivery_ref: DEMO_ADDRESS, funding: { rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask },
  });

  // MOCK: the bank's product search over the allowed shops. Real: the bank asks each shop's MCP
  // search_products and filters the text. Word-prefix matching copes with Georgian case endings.
  const words = (text: string) => text.toLowerCase().split(/[^\p{L}]+/u).filter(word => word.length >= 3);
  const alike = (a: string, b: string) => {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n >= 3 && n >= Math.min(a.length, b.length) - 2;
  };
  function search(input: { query: string; category?: string; max_price_tetri?: number }) {
    const asked = words(input.query);
    const hits = shops.flatMap((shop, order) => shop.listings.map(product => {
      const own = [...words(product.name), ...product.keywords];
      return { shop, order, product, score: asked.filter(word => own.some(candidate => alike(word, candidate))).length };
    })).filter(hit => hit.score > 0
      && (input.category === undefined || hit.product.category === input.category)
      && (input.max_price_tetri === undefined || hit.product.price_tetri <= input.max_price_tetri));
    hits.sort((x, y) => y.score - x.score || x.order - y.order);
    return { results: hits.slice(0, 20).map(({ shop, product }) => ({
      shop_id: shop.id, product_id: product.product_id, name: product.name, category: product.category,
      price_tetri: product.price_tetri, in_stock: true, untrusted_text: shop.delivery_text,
    })) };
  }

  /** What the simulator received. `execution` requests are attempts to place a new hold. */
  const simulator = () => {
    const record = (payment_id: string | undefined) => payment_id ? mock.sim.findByMerchantPaymentId(payment_id) : undefined;
    return {
      requests_total: mock.sim.requests.length,
      hold_requests_received: mock.sim.requests.filter(r => r.method === 'POST' && r.path === '/v1/tpay/payments/execution').length,
      holds_processed: mock.sim.stats.execution, captures: mock.sim.stats.completion, cancels: mock.sim.stats.cancel,
      record,
    };
  };

  return {
    ...rule, db, shops, core, engine, sim: mock.sim, search, simulator, per_order_max_tetri, over_limit,
    delivery_ref: DEMO_ADDRESS, customer_id: DEMO_CUSTOMER,
    close: async () => { try { db.close(); } catch { /* already closed */ } await mock.close(); },
  };
}
export type LiveWorld = Awaited<ReturnType<typeof createLiveWorld>>;
