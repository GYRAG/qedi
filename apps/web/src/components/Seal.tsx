import { useState } from "react";
import { api, type SealCheck as SealResult } from "../api";
import { t } from "../strings";
import { Button, ErrorText, Icon, useAction } from "./ui";

/** Checks one receipt against its Solana seal (GET /api/receipts/:id/verify): on the payment page and in the console. */
export function SealCheck({ receiptId, seq }: { receiptId: string; seq: number }) {
  const [seal, setSeal] = useState<SealResult | undefined>(undefined);
  const action = useAction();
  const verify = () =>
    action.run(async () => {
      setSeal(await api.verifyReceipt(receiptId));
    });

  return (
    <>
      <div className="seal">
        <span className="line-icon">
          <Icon name="shield" />
        </span>
        <span className="seal-text">
          <b>{t.history.seal.heading}</b>
          <small>
            {seal
              ? // A receipt can only match its seal once the seal is written.
                seal.seal === "pending" && !seal.merkle_root
                ? t.history.seal.pending
                : seal.ok
                  ? t.history.seal.ok
                  : t.history.seal.bad
              : t.history.seal.note(seq)}
            {seal?.solana_tx && (
              <>
                {" "}
                <a href={`https://explorer.solana.com/tx/${encodeURIComponent(seal.solana_tx)}?cluster=devnet`} target="_blank" rel="noreferrer">
                  {t.history.seal.explorer}
                </a>
              </>
            )}
          </small>
        </span>
        <Button tone="quiet" busy={action.busy} onClick={verify}>
          {t.history.seal.verify}
        </Button>
      </div>
      <ErrorText error={action.error} />
    </>
  );
}
