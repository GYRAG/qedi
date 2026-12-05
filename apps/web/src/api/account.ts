import { canonical, type Receipt, type Signed } from '@qedi/shared';
import { grantHash } from '../hash';
let session: Promise<string> | undefined;
export async function accountGet<T>(path: string): Promise<T> {
  const r = await fetch(path); const data = await r.json();
  if (!r.ok) throw new Error(data.error?.message ?? `HTTP ${r.status}`); return data;
}
export async function accountPost<T>(path: string, body: unknown = {}): Promise<T> {
  session ??= accountGet<{ csrf: string }>('/api/customer/session').then(x => x.csrf);
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-qedi-csrf': await session }, body: JSON.stringify(body) });
  const data = await r.json(); if (!r.ok) throw new Error(data.error?.message ?? `HTTP ${r.status}`); return data;
}
export async function verifyAccountReceipt(id: string, payment: { id: string; amount_tetri: number; cart: unknown; state: string }) {
  const v = await accountGet<{ ok: boolean; signature_valid: boolean; receipt: Signed<Receipt>; public_key: string }>('/api/receipts/' + encodeURIComponent(id) + '/verify');
  const decode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', decode(v.public_key), { name: 'Ed25519' }, false, ['verify']);
  const r = v.receipt;
  const signed = r.domain === 'qedi/receipt/v1' && r.signer === 'bank' && await crypto.subtle.verify('Ed25519', key, decode(r.sig), new TextEncoder().encode(canonical({ domain: r.domain, payload: r.payload })));
  return v.ok && signed && r.payload.payment_id === payment.id && r.payload.amount_tetri === payment.amount_tetri && r.payload.cart_hash === await grantHash(payment.cart) && r.payload.state === payment.state;
}
export interface ChatEvent { type: 'step' | 'decision' | 'done' | 'error'; text: string; data?: unknown }
export async function accountChat(message: string, request_id: string, emit: (e: ChatEvent) => void) {
  const r = await fetch('/agent/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, request_id }) });
  if (!r.ok) { const data = await r.json(); throw new Error(data.error?.message ?? `HTTP ${r.status}`); }
  if (!r.body) throw new Error('No agent response stream');
  const reader = r.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
  while (true) {
    const { value, done } = await reader.read(); buffer += decoder.decode(value, { stream: !done });
    let boundary: number;
    while ((boundary = buffer.indexOf('\n\n')) >= 0) {
      const event = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
      for (const line of event.split('\n')) if (line.startsWith('data: ')) emit(JSON.parse(line.slice(6)));
    }
    if (done) break;
  }
}
