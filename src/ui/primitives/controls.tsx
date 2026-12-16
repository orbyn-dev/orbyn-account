import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";

export type ButtonTone = "primary" | "secondary" | "quiet" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  tone?: ButtonTone;
  small?: boolean;
  busy?: boolean;
  icon?: ReactNode;
}

/** The native button classes: `btn` plus its tone and size modifiers (the CSS lives in app.css). */
const buttonClass = (tone: ButtonTone, small?: boolean, extra?: string) =>
  ["btn", `btn-${tone}`, small ? "btn-small" : "", extra ?? ""].filter(Boolean).join(" ");

export function Button({
  tone = "secondary",
  small,
  busy,
  icon,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={buttonClass(tone, small, className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
    >
      {busy ? <span className="spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}

interface LinkButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  tone?: ButtonTone;
  small?: boolean;
  icon?: ReactNode;
}

/** The Button look on a plain link, for the isolated public pages that render before the router exists. */
export function LinkButton({ tone = "secondary", small, icon, children, className, ...rest }: LinkButtonProps) {
  return (
    <a {...rest} className={buttonClass(tone, small, className)}>
      {icon}
      {children}
    </a>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  pressed?: boolean;
}

export function IconButton({ label, pressed, title, children, className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={["icon-btn", className ?? ""].filter(Boolean).join(" ")}
      aria-label={label}
      aria-pressed={pressed}
      title={title ?? label}
    >
      {children}
    </button>
  );
}
