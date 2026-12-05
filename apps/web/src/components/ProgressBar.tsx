import { cx } from "../lib/ui";

/** value is 0–100. tone "ask" turns amber when the amount is over the limit. */
export function ProgressBar({ value, tone, label }: { value: number; tone?: "ok" | "ask"; label: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className={cx("progress", tone && `progress--${tone}`)} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v}>
      <span style={{ width: `${v}%` }} />
    </div>
  );
}
