import type { ReactNode } from "react";
import { Ban, Check, CircleAlert, Clock, Minus } from "lucide-react";
import { cx, type Tone } from "../lib/ui";

/** The icon always comes with the tone, so status never relies on color alone. */
export function StatusIcon({ tone }: { tone: Tone }) {
  const Icon = tone === "ok" ? Check : tone === "ask" ? Clock : tone === "no" ? Ban : tone === "primary" ? CircleAlert : Minus;
  return <Icon aria-hidden="true" strokeWidth={2.2} />;
}

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={cx("badge", `badge--${tone}`)}>
      <StatusIcon tone={tone} />
      {children}
    </span>
  );
}
