import { useEffect, useRef, type ReactNode } from "react";
import { Portal } from "./Portal";

/**
 * A centred dialog: a native <dialog> in the top layer, so the browser owns focus
 * containment, Escape and the scrim. Escape and a click outside close it; focus
 * returns to whatever opened it.
 */
export function Modal({ label, onClose, className, children }: { label: string; onClose: () => void; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    const autofocus = dialog.querySelector<HTMLElement>("[data-autofocus]");
    const focusable = dialog.querySelector<HTMLElement>('button, a[href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])');
    (autofocus ?? focusable ?? dialog).focus();
    return () => {
      if (dialog.open) dialog.close();
      opener?.focus();
    };
  }, []);
  return (
    <Portal>
      <dialog
        ref={ref}
        className={className ? `authcard ${className}` : "authcard"}
        style={{ width: "var(--sp-440)" }}
        aria-label={label}
        onCancel={(event) => {
          event.preventDefault();
          onClose();
        }}
        onClick={(event) => {
          // Only a click on the backdrop itself reports the dialog as the target.
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {children}
      </dialog>
    </Portal>
  );
}
