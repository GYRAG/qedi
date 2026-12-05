import { newId, sign, verify, loadKeys, type Cart, type CartItem, type DeliveryEvent, type Signed } from "./shared-shim.js";
import type { DeliverySlot, Kind, ShopConfig, TechProduct } from "./catalog.js";

export class ShopError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const CART_TTL_MS = 15 * 60 * 1000;

export interface SearchFilters {
  query?: string;
  kind?: Kind;
  brand?: string;
  min_price_tetri?: number;
  max_price_tetri?: number;
  anc?: boolean;
  form?: string;
  in_stock_only?: boolean;
  sort?: "price_asc" | "price_desc" | "relevance";
  limit?: number;
}

export interface ShopSnapshot {
  slots: { slot_id: string; available: boolean }[];
  products: { product_id: string; in_stock: boolean; price_tetri: number; description: string }[];
  carts: [string, { signed: Signed<Cart>; slot_id: string; ordered_payment_id?: string }][];
  orders: Order[];
}

interface Order {
  payment_id: string; cart_id: string; source: "agent" | "storefront";
  status: "placed" | DeliveryEvent["kind"]; events: DeliveryEvent[]; cart: Cart; slot?: DeliverySlot; at: string;
}

/** Normalises text for matching: lowercase, no punctuation. */
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** One shop's state. Pure logic, no HTTP. */
export class Shop {
  private carts = new Map<string, { signed: Signed<Cart>; slot: DeliverySlot; ordered_payment_id?: string }>();
  private orders = new Map<string, Order>();
  constructor(private cfg: ShopConfig, private makeConfig: () => ShopConfig, private now: () => Date = () => new Date()) {}

  get id() { return this.cfg.shop_id; }
  get name() { return this.cfg.name; }
  get products() { return this.cfg.products; }

  /** Every query word must appear in the product's name, brand, colour, tags or key specs. */
  search(f: SearchFilters = {}): TechProduct[] {
    const words = norm(f.query ?? "").split(" ").filter(Boolean);
    let out = this.cfg.products.filter((p) => {
      if (f.kind && p.kind !== f.kind) return false;
      if (f.brand && p.brand.toLowerCase() !== f.brand.toLowerCase()) return false;
      if (f.min_price_tetri !== undefined && p.price_tetri < f.min_price_tetri) return false;
      if (f.max_price_tetri !== undefined && p.price_tetri > f.max_price_tetri) return false;
      if (f.anc !== undefined && Boolean(p.specs.anc) !== f.anc) return false;
      if (f.form && p.specs.form !== f.form) return false;
      if (f.in_stock_only && !p.in_stock) return false;
      if (!words.length) return true;
      const hay = norm([p.name, p.brand, p.color, p.kind, ...p.tags, ...Object.entries(p.specs).map(([k, v]) => `${k} ${v}`)].join(" "));
      return words.every((w) => hay.includes(w));
    });
    if (f.sort === "price_asc") out = [...out].sort((a, b) => a.price_tetri - b.price_tetri);
    if (f.sort === "price_desc") out = [...out].sort((a, b) => b.price_tetri - a.price_tetri);
    return out.slice(0, Math.min(Math.max(f.limit ?? 20, 1), 100));
  }

  brands(kind?: Kind) {
    return [...new Set(this.cfg.products.filter((p) => !kind || p.kind === kind).map((p) => p.brand))].sort();
  }

  getProduct(product_id: string): TechProduct {
    const p = this.cfg.products.find((x) => x.product_id === product_id);
    if (!p) throw new ShopError("UNKNOWN_PRODUCT", `No product ${product_id}`);
    return p;
  }

  deliveryOptions(): DeliverySlot[] {
    return this.cfg.slots.filter((s) => s.available);
  }

  /** Builds and signs a cart. Without delivery_slot_id the cheapest open slot is used. */
  createCheckout(items: { product_id: string; qty: number }[], delivery_ref: string, delivery_slot_id?: string): Signed<Cart> {
    if (items.length === 0) throw new ShopError("INVALID_CART", "Cart is empty");
    if (!delivery_ref) throw new ShopError("INVALID_CART", "delivery_ref is required");
    const seen = new Set<string>();
    const lines: CartItem[] = items.map(({ product_id, qty }) => {
      if (!Number.isInteger(qty) || qty < 1 || qty > 10) throw new ShopError("INVALID_CART", `Quantity for ${product_id} must be an integer 1–10`);
      if (seen.has(product_id)) throw new ShopError("INVALID_CART", `Duplicate line for ${product_id}`);
      seen.add(product_id);
      const p = this.getProduct(product_id);
      if (!p.in_stock) throw new ShopError("OUT_OF_STOCK", `${p.name} is out of stock`);
      return { product_id, name: p.name, category: p.category, qty, unit_price_tetri: p.price_tetri };
    });

    let slot: DeliverySlot | undefined;
    if (delivery_slot_id) {
      slot = this.cfg.slots.find((s) => s.slot_id === delivery_slot_id);
      if (!slot) throw new ShopError("UNKNOWN_SLOT", `No delivery slot ${delivery_slot_id}`);
      if (!slot.available) throw new ShopError("SLOT_UNAVAILABLE", `Delivery slot "${slot.label}" is not available`);
    } else {
      slot = [...this.deliveryOptions()].sort((a, b) => a.fee_tetri - b.fee_tetri)[0];
      if (!slot) throw new ShopError("NO_DELIVERY", "No delivery slots available");
    }

    const itemsTotal = lines.reduce((sum, l) => sum + l.qty * l.unit_price_tetri, 0);
    const cart: Cart = {
      id: newId("cart"), shop_id: this.cfg.shop_id, items: lines,
      fees_tetri: slot.fee_tetri, total_tetri: itemsTotal + slot.fee_tetri, currency: "GEL",
      delivery_ref, expires_at: new Date(this.now().getTime() + CART_TTL_MS).toISOString(),
    };
    const signed = sign("qedi/cart/v1", cart, this.cfg.shop_id);
    this.carts.set(cart.id, { signed, slot });
    return signed;
  }

  slotOf(cart_id: string): DeliverySlot | undefined { return this.carts.get(cart_id)?.slot; }

  /**
   * Called by the bank after the hold. On a serverless host the cart may have been created on another instance,
   * so the caller can pass the signed cart back; we accept it only if it carries this shop's own signature.
   */
  placeOrder(cart_id: string, payment_id: string, signedCart?: Signed<Cart>, source: Order["source"] = "agent"): { ok: true; order_id: string } {
    let c = this.carts.get(cart_id);
    if (!c && signedCart) {
      if (signedCart.payload.id !== cart_id || !verify(signedCart, loadKeys(this.cfg.shop_id).publicKeyB64u)) throw new ShopError("BAD_CART_SIGNATURE", "Cart was not signed by this shop");
      c = { signed: signedCart, slot: this.cfg.slots.find((s) => s.fee_tetri === signedCart.payload.fees_tetri) ?? this.cfg.slots[0] };
      this.carts.set(cart_id, c);
    }
    if (!c) throw new ShopError("UNKNOWN_CART", `No cart ${cart_id}`);
    if (new Date(c.signed.payload.expires_at) < this.now()) throw new ShopError("CART_EXPIRED", "Cart expired");
    if (c.ordered_payment_id && c.ordered_payment_id !== payment_id) throw new ShopError("CART_ALREADY_USED", "Cart already ordered");
    c.ordered_payment_id = payment_id;
    if (!this.orders.has(payment_id)) {
      this.orders.set(payment_id, { payment_id, cart_id, source, status: "placed", events: [], cart: c.signed.payload, slot: c.slot, at: this.now().toISOString() });
    }
    return { ok: true, order_id: payment_id };
  }

  getOrder(payment_id: string) {
    const o = this.orders.get(payment_id);
    if (!o) throw new ShopError("UNKNOWN_ORDER", `No order for ${payment_id}`);
    return { status: o.status, events: o.events, delivery: o.slot?.label };
  }

  listOrders() {
    return [...this.orders.values()].reverse();
  }

  // ---- demo admin ----

  recordDelivery(payment_id: string, kind: DeliveryEvent["kind"], note?: string): Signed<DeliveryEvent> {
    const o = this.orders.get(payment_id);
    if (!o) throw new ShopError("UNKNOWN_ORDER", `No order for ${payment_id}`);
    const ev: DeliveryEvent = { payment_id, shop_id: this.cfg.shop_id, kind, at: this.now().toISOString(), note };
    o.status = kind;
    o.events.push(ev);
    return sign("qedi/delivery/v1", ev, this.cfg.shop_id);
  }

  /** Pickup (the free option) on or off. Same name as the supermarket's switch so the demo controls keep working. */
  setFreeSlot(available: boolean) {
    for (const s of this.cfg.slots) if (s.fee_tetri === 0) s.available = available;
  }

  setSlot(slot_id: string, available: boolean) {
    const s = this.cfg.slots.find((x) => x.slot_id === slot_id);
    if (!s) throw new ShopError("UNKNOWN_SLOT", `No delivery slot ${slot_id}`);
    s.available = available;
  }

  setStock(product_id: string, in_stock: boolean) { this.getProduct(product_id).in_stock = in_stock; }

  setPrice(product_id: string, price_tetri: number) {
    if (!Number.isInteger(price_tetri) || price_tetri < 1) throw new ShopError("INVALID_PRICE", "price_tetri must be a positive integer");
    this.getProduct(product_id).price_tetri = price_tetri;
  }

  /** Red-team helper: appends text to a product description (descriptions are untrusted shop text). */
  inject(product_id: string, text: string) {
    const p = this.getProduct(product_id);
    p.description = `${p.description} ${text}`;
  }

  state() {
    return {
      slots: this.cfg.slots,
      products: this.cfg.products.map(({ product_id, name, kind, brand, price_tetri, in_stock, description }) => ({ product_id, name, kind, brand, price_tetri, in_stock, description })),
      orders: this.listOrders().length,
    };
  }

  /** Everything that changes at run time, as JSON (for shared storage between serverless instances). */
  snapshot(): ShopSnapshot {
    return {
      slots: this.cfg.slots.map(({ slot_id, available }) => ({ slot_id, available })),
      products: this.cfg.products.map(({ product_id, in_stock, price_tetri, description }) => ({ product_id, in_stock, price_tetri, description })),
      carts: [...this.carts.entries()].map(([id, c]) => [id, { signed: c.signed, slot_id: c.slot.slot_id, ordered_payment_id: c.ordered_payment_id }]),
      orders: [...this.orders.values()],
    };
  }

  restore(snap: ShopSnapshot) {
    this.cfg = this.makeConfig();
    for (const s of snap.slots) { const x = this.cfg.slots.find((y) => y.slot_id === s.slot_id); if (x) x.available = s.available; }
    for (const p of snap.products) { const x = this.cfg.products.find((y) => y.product_id === p.product_id); if (x) Object.assign(x, { in_stock: p.in_stock, price_tetri: p.price_tetri, description: p.description }); }
    this.carts = new Map(snap.carts.map(([id, c]) => [id, { signed: c.signed, slot: this.cfg.slots.find((s) => s.slot_id === c.slot_id) ?? this.cfg.slots[0], ordered_payment_id: c.ordered_payment_id }]));
    this.orders = new Map(snap.orders.map((o) => [o.payment_id, o]));
  }

  reset() {
    this.cfg = this.makeConfig();
    this.carts.clear();
    this.orders.clear();
  }
}
