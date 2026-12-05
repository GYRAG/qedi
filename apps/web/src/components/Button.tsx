import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "../lib/ui";

export type ButtonVariant = "primary" | "ask" | "secondary" | "ghost" | "danger" | "on-navy" | "on-navy-ghost";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "lg";
  block?: boolean;
  loading?: boolean;
  icon?: ReactNode;
  pulse?: boolean;
}

export function Button({ variant = "secondary", size = "md", block, loading, icon, pulse, className, children, disabled, ...rest }: Props) {
  return (
    <button
      {...rest}
      className={cx("btn", `btn--${variant}`, size === "lg" && "btn--lg", block && "btn--block", loading && "is-loading", pulse && "btn--pulse", className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {icon}
      {children}
    </button>
  );
}
