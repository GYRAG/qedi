import { useSyncExternalStore } from "react";
import { passkeys } from "../api";
import { t } from "../strings";
import { Button, Notice } from "./ui";

export const usePasskeyStatus = () => useSyncExternalStore(passkeys.subscribe, passkeys.status);

/** The button that confirms a grant: a passkey, the demo, or the plain fallback while the bank has no passkey routes. */
export function PasskeyButton({ busy, disabled, onClick }: { busy?: boolean; disabled?: boolean; onClick: () => void }) {
  const status = usePasskeyStatus();
  const label = status === "demo" ? t.passkey.confirmMock : status === "missing" ? t.passkey.confirmPlain : t.passkey.confirm;
  return (
    <Button tone="action" icon={status === "missing" ? "check" : "lock"} busy={busy} disabled={disabled} onClick={onClick}>
      {label}
    </Button>
  );
}

/** Says why the button no longer asks for a passkey. Shown only on the fallback. */
export function PasskeyFallbackNote() {
  return usePasskeyStatus() === "missing" ? (
    <Notice tone="attention" icon="ask">
      {t.passkey.fallback}
    </Notice>
  ) : null;
}
