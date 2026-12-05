// Connects the mock bank to Gari's Solana sealer (services/seal) when SOLANA_SEAL=1.
// Off by default so the demo runs without devnet; then receipts are signed but not sealed ("seal": "off").
type Log = (kind: "ok" | "error" | "check", text: string) => void;
interface Sealer { add(r: unknown): void; start(): void; proof(r: unknown): Promise<Record<string, unknown>> }

let real: Sealer | undefined;
const queued: unknown[] = [];

export const sealer = {
  add(r: unknown) { if (real) real.add(r); else queued.push(r); },
  async proof(r: unknown): Promise<Record<string, unknown>> {
    return real ? real.proof(r) : { seal: "off", note: "Solana sealing is off. Start the bank with SOLANA_SEAL=1." };
  },
  async start(log: Log) {
    if (process.env.SOLANA_SEAL !== "1") return;
    try {
      const mod = await import("../../seal/src/index.js");
      real = mod.createSealer({ intervalMs: Number(process.env.SEAL_INTERVAL_MS ?? 30_000), onLog: log }) as unknown as Sealer;
      for (const r of queued.splice(0)) real.add(r);
      real.start();
      log("ok", `Solana Devnet ბეჭდვა ჩართულია (ყოველ ${Number(process.env.SEAL_INTERVAL_MS ?? 30_000) / 1000} წამში)`);
    } catch (e) {
      log("error", `Solana-ს მოდული ვერ ჩაიტვირთა: გაუშვი npm install services/seal-ში (${e instanceof Error ? e.message.slice(0, 80) : e})`);
    }
  },
};
