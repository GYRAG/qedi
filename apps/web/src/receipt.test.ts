import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { sign, hashOf, publicKeyToB64u } from '@qedi/shared/node';
import { verifyBrowserReceipt } from './receipt';
import type { PaymentView, SealCheck } from './api/types';

test('browser WebCrypto verifies the signed captured receipt; changed amount, cart and state fail',async()=>{
  const bank=generateKeyPairSync('ed25519');
  const cart={id:'cart_1',shop_id:'shop_b',items:[],fees_tetri:500,total_tetri:9320,currency:'GEL' as const,delivery_ref:'addr_demo_home',expires_at:'2099-01-01T00:00:00Z'};
  const receipt=sign('qedi/receipt/v1',{id:'rcpt_1',seq:1,payment_id:'pay_1',rule_hash:'rule-hash',cart_hash:hashOf(cart),amount_tetri:9320,state:'captured' as const,at:'2026-12-06T00:00:00Z'},'bank',bank.privateKey);
  const p:PaymentView={id:'pay_1',state:'captured',amount_tetri:9320,cart,receipts:[receipt],reasons:[],shop_id:'shop_b',rail:'simulator',created_at:'2026-12-06T00:00:00Z',updated_at:'2026-12-06T00:00:00Z'};
  const v={ok:true,seal:'pending',merkle_root:'',solana_tx:'',receipt,public_key:publicKeyToB64u(bank.publicKey)} as SealCheck;
  assert.equal(await verifyBrowserReceipt(v,[p]),true);
  for(const change of [{amount_tetri:10400},{cart_hash:'other-cart'},{state:'held' as const}]){
    const changed={...receipt,payload:{...receipt.payload,...change}};
    assert.equal(await verifyBrowserReceipt({...v,receipt:changed},[{...p,receipts:[changed]}]),false);
  }
  assert.equal(await verifyBrowserReceipt(v,[{...p,id:'foreign-payment'}]),false);
});
