import type { KeyObject } from "node:crypto";
import { newId, sign, type Cart, type CartItem, type Category, type DeliveryEvent, type Product, type Signed } from "@qedi/shared/node";
import type { ShopConfig } from "./catalog";

export class ShopError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const CART_TTL_MS = 10 * 60 * 1000;

interface StoredCart { signed: Signed<Cart>; ordered_payment_id?: string }
interface Order { payment_id: string; cart_id: string; status: "placed" | DeliveryEvent["kind"]; events: DeliveryEvent[] }

/** One shop's state. Pure logic, no HTTP, so it's easy to test. */
export class Shop {
  private carts = new Map<string, StoredCart>();
  private orders = new Map<string, Order>();
  private cfg: ShopConfig;

  constructor(private makeConfig: () => ShopConfig, private key: KeyObject, private now: () => Date = () => new Date()) {
    this.cfg = makeConfig();
  }

  get id() { return this.cfg.shop_id; }
  get name() { return this.cfg.name; }

  search(query: string, category?: Category): Product[] {
    const q = query.trim().toLowerCase();
    return this.cfg.products.filter((p) =>
      (!category || p.category === category) &&
      (q === "" || p.name.toLowerCase().includes(q) || p.product_id.includes(q)));
  }

  getProduct(product_id: string): Product {
    const p = this.cfg.products.find((x) => x.product_id === product_id);
    if (!p) throw new ShopError("UNKNOWN_PRODUCT", `No product ${product_id}`);
    return p;
  }

  /** Builds and signs a cart. Delivery is this shop's flat fee. */
  createCheckout(items: { product_id: string; qty: number }[], delivery_ref: string): Signed<Cart> {
    if (items.length === 0) throw new ShopError("INVALID_CART", "Cart is empty");
    if (!delivery_ref) throw new ShopError("INVALID_CART", "delivery_ref is required");
    const seen = new Set<string>();
    const lines: CartItem[] = items.map(({ product_id, qty }) => {
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw new ShopError("INVALID_CART", `Quantity for ${product_id} must be an integer 1–99`);
      if (seen.has(product_id)) throw new ShopError("INVALID_CART", `Duplicate line for ${product_id}`);
      seen.add(product_id);
      const p = this.getProduct(product_id);
      if (!p.in_stock) throw new ShopError("OUT_OF_STOCK", `${p.name} is out of stock`);
      return { product_id, name: p.name, category: p.category, qty, unit_price_tetri: p.price_tetri };
    });

    const itemsTotal = lines.reduce((sum, l) => sum + l.qty * l.unit_price_tetri, 0);
    const cart: Cart = {
      id: newId("cart"),
      shop_id: this.cfg.shop_id,
      items: lines,
      fees_tetri: this.cfg.delivery_fee_tetri,
      total_tetri: itemsTotal + this.cfg.delivery_fee_tetri,
      currency: "GEL",
      delivery_ref,
      expires_at: new Date(this.now().getTime() + CART_TTL_MS).toISOString(),
    };
    const signed = sign("qedi/cart/v1", cart, this.cfg.shop_id, this.key);
    this.carts.set(cart.id, { signed });
    return signed;
  }

  /**
   * Called by the bank after the hold. The payment↔cart binding is checked before expiry, so the bank can
   * replay the same call after a timeout (same payment: ok) while a different payment is refused.
   */
  placeOrder(cart_id: string, payment_id: string): { ok: true } {
    const c = this.carts.get(cart_id);
    if (!c) throw new ShopError("UNKNOWN_CART", `No cart ${cart_id}`);
    if (c.ordered_payment_id === payment_id) return { ok: true };
    if (c.ordered_payment_id) throw new ShopError("CART_ALREADY_USED", "Cart already ordered with another payment");
    if (new Date(c.signed.payload.expires_at) < this.now()) throw new ShopError("CART_EXPIRED", "Cart expired");
    c.ordered_payment_id = payment_id;
    this.orders.set(payment_id, { payment_id, cart_id, status: "placed", events: [] });
    return { ok: true };
  }

  getOrder(payment_id: string): { status: Order["status"]; events: DeliveryEvent[] } {
    const o = this.orders.get(payment_id);
    if (!o) throw new ShopError("UNKNOWN_ORDER", `No order for ${payment_id}`);
    return { status: o.status, events: o.events };
  }

  // ---- demo admin ----

  /** MOCK: simulated delivery. Real: the courier's status feed. */
  recordDelivery(payment_id: string, kind: DeliveryEvent["kind"], note?: string): Signed<DeliveryEvent> {
    const o = this.orders.get(payment_id);
    if (!o) throw new ShopError("UNKNOWN_ORDER", `No order for ${payment_id}`);
    const ev: DeliveryEvent = { payment_id, shop_id: this.cfg.shop_id, kind, at: this.now().toISOString(), ...(note ? { note } : {}) };
    o.status = kind;
    o.events.push(ev);
    return sign("qedi/delivery/v1", ev, this.cfg.shop_id, this.key);
  }

  setStock(product_id: string, in_stock: boolean) {
    this.getProduct(product_id).in_stock = in_stock;
  }

  /** Red-team helper: appends text to a product description (the description is untrusted shop text). */
  inject(product_id: string, text: string) {
    const p = this.getProduct(product_id);
    p.description = `${p.description} ${text}`;
  }

  state() {
    return {
      shop_id: this.cfg.shop_id,
      name: this.cfg.name,
      delivery_fee_tetri: this.cfg.delivery_fee_tetri,
      products: this.cfg.products.map(({ product_id, name, price_tetri, in_stock, description }) => ({ product_id, name, price_tetri, in_stock, description })),
      orders: [...this.orders.values()],
    };
  }

  reset() {
    this.cfg = this.makeConfig();
    this.carts.clear();
    this.orders.clear();
  }
}
