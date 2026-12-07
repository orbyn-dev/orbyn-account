import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motionMs } from "../styles/tokens";

export const TOAST_MS = 4_000;
export const TOAST_UNDO_MS = 5_000;
export const MAX_TOASTS = 3;

export interface ToastState {
  id: number;
  message: string;
  undo?: () => void;
  focusUndo?: boolean;
  focusRowOnUndo?: string;
  secondary?: { label: string; run: () => void };
  ms?: number;
  spoken?: string;
  leaving?: boolean;
}

export interface ToastOptions {
  focusUndo?: boolean;
  focusRowOnUndo?: string;
  secondary?: { label: string; run: () => void };
  ms?: number;
  spoken?: string;
}

interface Ui {
  showToast: (message: string, undo?: () => void, options?: ToastOptions) => void;
  dismissToast: (id: number) => void;
}

const UiContext = createContext<Ui | null>(null);
const ToastContext = createContext<{ toasts: ToastState[]; dismissToast: (id: number) => void } | null>(null);
let toastCounter = 0;

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastState[]>([]);

  const showToast = useCallback((message: string, undo?: () => void, options?: ToastOptions) => {
    const next: ToastState = {
      id: ++toastCounter,
      message,
      undo,
      focusUndo: options?.focusUndo,
      focusRowOnUndo: options?.focusRowOnUndo,
      secondary: options?.secondary,
      ms: options?.ms,
      spoken: options?.spoken,
    };
    setToasts((all) => [...all, next].slice(-MAX_TOASTS));
  }, []);

  const leaving = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = leaving.current;
    return () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((all) => all.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    const timer = setTimeout(() => {
      leaving.current.delete(timer);
      setToasts((all) => all.filter((t) => t.id !== id));
    }, motionMs("fast") * 0.7);
    leaving.current.add(timer);
  }, []);

  const value = useMemo<Ui>(() => ({ showToast, dismissToast }), [showToast, dismissToast]);
  const toastState = useMemo(() => ({ toasts, dismissToast }), [toasts, dismissToast]);
  return (
    <UiContext.Provider value={value}>
      <ToastContext.Provider value={toastState}>{children}</ToastContext.Provider>
    </UiContext.Provider>
  );
}

export function useToasts() {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToasts needs a UiProvider");
  return value;
}

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error("useUi needs a UiProvider");
  return ui;
}
