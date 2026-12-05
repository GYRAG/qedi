import { execFileSync } from 'node:child_process';
import { sign, verify } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const executable = fileURLToPath(new URL(
  './target/debug/qedi-receipt-engine' + (process.platform === 'win32' ? '.exe' : ''),
  import.meta.url,
));

function rust(command, value) {
  const output = execFileSync(executable, [command], {
    input: JSON.stringify(value), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  return JSON.parse(output);
}

function requireBankKey(key, type) {
  if (key?.asymmetricKeyType !== 'ed25519' || key.type !== type) {
    throw new TypeError('Expected a trusted Ed25519 ' + type + ' KeyObject');
  }
}

export function signReceipt(payload, bankPrivateKey) {
  requireBankKey(bankPrivateKey, 'private');
  const { signing_text } = rust('prepare', payload);
  return {
    ...JSON.parse(signing_text), signer: 'bank',
    sig: sign(null, Buffer.from(signing_text), bankPrivateKey).toString('base64url'),
  };
}

export function inspectReceipt(receipt, bankPublicKey) {
  requireBankKey(bankPublicKey, 'public');
  const { signing_text, fingerprint } = rust('inspect', receipt);
  if (!verify(null, Buffer.from(signing_text), bankPublicKey, Buffer.from(receipt.sig, 'base64url'))) {
    throw new Error('Invalid bank receipt signature');
  }
  return { fingerprint };
}

export function proveReceipt(receipts, index, bankPublicKey) {
  for (const receipt of receipts) inspectReceipt(receipt, bankPublicKey);
  return rust('prove', { receipts, index });
}

export function verifyInclusion(receipt, steps, trustedRoot, bankPublicKey) {
  inspectReceipt(receipt, bankPublicKey);
  return rust('check-proof', { receipt, steps, trusted_root: trustedRoot }).included;
}
