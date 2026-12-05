import { canonical } from '@qedi/shared';
import { grantHash } from './hash';
import type { PaymentView, SealCheck } from './api/types';
export async function verifyBrowserReceipt(v: SealCheck, payments: PaymentView[]) {
  const r=v.receipt; if(!r || !v.public_key) return false;
  const p=payments.find(p=>p.id===r.payload.payment_id);
  if(!p || r.domain!=='qedi/receipt/v1' || r.signer!=='bank')return false;
  const saved=p.receipts.find(x=>x.payload.id===r.payload.id);
  if(!saved || canonical(saved.payload)!==canonical(r.payload) || r.payload.amount_tetri!==p.amount_tetri || r.payload.cart_hash!==await grantHash(p.cart))return false;
  const decode=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey('raw',decode(v.public_key),{name:'Ed25519'},false,['verify']);
  return crypto.subtle.verify('Ed25519',key,decode(r.sig),new TextEncoder().encode(canonical({domain:r.domain,payload:r.payload})));
}
