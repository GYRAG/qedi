import { newId, sign, type Cart, type CartItem, type Category, type DeliveryEvent, type Product, type Signed } from "./shared-shim.js";
import type { DeliverySlot, ShopConfig } from "./catalog.js";

export class ShopError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const CART_TTL_MS = 10 * 60 * 1000;

interface StoredCart { signed: Signed<Cart>; slot: DeliverySlot; ordered_payment_id?: string }
interface Order { payment_id: string; cart_id: string; status: "placed" | DeliveryEvent["kind"]; events: DeliveryEvent[] }

/** One shop's state. Pure logic, no HTTP, so it's easy to test. */
export class Shop {
  private carts = new Map<string, StoredCart>();
  private orders = new Map<string, Order>();
  constructor(private cfg: ShopConfig, private makeConfig: () => ShopConfig, private now: () => Date = () => new Date()) {}

  get id() { return this.cfg.shop_id; }

  search(query: string, category?: Category): Product[] {
    const q = query.trim().toLowerCase();
    return this.cfg.products.filter((p) =>
      (!category || p.category === category) &&
      (q === "" || p.name.toLowerCase().includes(q) || p.product_id.includes(q) || p.description.toLowerCase().includes(q)));
  }

  getProduct(product_id: string): Product {
    const p = this.cfg.products.find((x) => x.product_id === product_id);
    if (!p) throw new ShopError("UNKNOWN_PRODUCT", `No product ${product_id}`);
    return p;
  }

  deliveryOptions(): DeliverySlot[] {
    return this.cfg.slots.filter((s) => s.available);
  }

  /**
   * Builds and signs a cart. delivery_slot_id is optional so the call stays valid under the current contract;
   * without it the cheapest available slot is used.
   */
  createCheckout(items: { product_id: string; qty: number }[], delivery_ref: string, delivery_slot_id?: string): Signed<Cart> {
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

    const open = this.deliveryOptions();
    let slot: DeliverySlot | undefined;
    if (delivery_slot_id) {
      slot = this.cfg.slots.find((s) => s.slot_id === delivery_slot_id);
      if (!slot) throw new ShopError("UNKNOWN_SLOT", `No delivery slot ${delivery_slot_id}`);
      if (!slot.available) throw new ShopError("SLOT_UNAVAILABLE", `Delivery slot "${slot.label}" is no longer available`);
    } else {
      slot = [...open].sort((a, b) => a.fee_tetri - b.fee_tetri)[0];
      if (!slot) throw new ShopError("NO_DELIVERY", "No delivery slots available");
    }

    const itemsTotal = lines.reduce((sum, l) => sum + l.qty * l.unit_price_tetri, 0);
    const cart: Cart = {
      id: newId("cart"),
      shop_id: this.cfg.shop_id,
      items: lines,
      fees_tetri: slot.fee_tetri,
      total_tetri: itemsTotal + slot.fee_tetri,
      currency: "GEL",
      delivery_ref,
      expires_at: new Date(this.now().getTime() + CART_TTL_MS).toISOString(),
    };
    const signed = sign("qedi/cart/v1", cart, this.cfg.shop_id);
    this.carts.set(cart.id, { signed, slot });
    return signed;
  }

  /** The slot a cart was built with. Not in the signed Cart yet (needs a contract change), so kept here. */
  slotOf(cart_id: string): DeliverySlot | undefined {
    return this.carts.get(cart_id)?.slot;
  }

  placeOrder(cart_id: string, payment_id: string): { ok: true } {
    const c = this.carts.get(cart_id);
    if (!c) throw new ShopError("UNKNOWN_CART", `No cart ${cart_id}`);
    if (new Date(c.signed.payload.expires_at) < this.now()) throw new ShopError("CART_EXPIRED", "Cart expired");
    if (c.ordered_payment_id && c.ordered_payment_id !== payment_id) throw new ShopError("CART_ALREADY_USED", "Cart already ordered");
    c.ordered_payment_id = payment_id;
    if (!this.orders.has(payment_id)) this.orders.set(payment_id, { payment_id, cart_id, status: "placed", events: [] });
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
    const ev: DeliveryEvent = { payment_id, shop_id: this.cfg.shop_id, kind, at: this.now().toISOString(), note };
    o.status = kind;
    o.events.push(ev);
    return sign("qedi/delivery/v1", ev, this.cfg.shop_id);
  }

  setFreeSlot(available: boolean) {
    for (const s of this.cfg.slots) if (s.fee_tetri === 0) s.available = available;
  }

  setStock(product_id: string, in_stock: boolean) {
    this.getProduct(product_id).in_stock = in_stock;
  }

  /** Red-team helper: appends text to a product description (the description is untrusted shop text). */
  inject(product_id: string, text: string) {
    const p = this.getProduct(product_id);
    p.description = `${p.description} ${text}`;
  }

  /** Demo panel view: every slot (open or not) and a short product list. */
  state() {
    return {
      slots: this.cfg.slots,
      products: this.cfg.products.map(({ product_id, name, price_tetri, in_stock, description }) => ({ product_id, name, price_tetri, in_stock, description })),
    };
  }

  reset() {
    this.cfg = this.makeConfig();
    this.carts.clear();
    this.orders.clear();
  }
}
