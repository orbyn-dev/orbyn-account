import { cloneElement, Fragment, isValidElement, useEffect, useState, type ReactElement } from "react";

import { motionMs } from "../../styles/tokens";

type Closable = ReactElement<{ closing?: boolean }>;

/**
 * What a surface that is leaving carries: it takes no focus or pointer at once, is hidden from
 * assistive technology, and `data-closing` lets the stylesheet fade it out.
 */
export function closingProps(closing: boolean | undefined) {
  return closing ? ({ inert: true, "aria-hidden": true, "data-closing": "" } as const) : {};
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/** The exit animation's length: the design's fast beat under reduced motion, the base beat otherwise. */
export function useExitMs(): number {
  const [reduced] = useState(prefersReducedMotion);
  return reduced ? motionMs("fast") : motionMs("baseOut");
}

/**
 * Keeps a surface mounted while it fades out. Wrap the conditional element,
 * `<Presence>{open ? <Menu … /> : null}</Presence>`: when it goes away the last element stays
 * for the exit, rendered with `closing`, which it applies with `closingProps` and must not act on.
 * Opening again while it fades mounts a fresh surface.
 */
export function Presence({ children, exitMs }: { children: Closable | null | false | undefined; exitMs?: number }) {
  const fallback = useExitMs();
  const element = isValidElement(children) ? (children as Closable) : null;
  const open = element !== null;
  const shown = useLingering(open, exitMs ?? fallback);
  const [kept, setKept] = useState<{ element: Closable | null; open: boolean; generation: number }>({ element, open, generation: 0 });
  // Taken while rendering, like `useLingering`, so the surface never unmounts for a frame.
  if (element && (kept.element !== element || !kept.open)) {
    setKept({ element, open: true, generation: kept.generation + (kept.open ? 0 : 1) });
  } else if (!element && kept.open) {
    setKept({ ...kept, open: false });
  }
  if (!shown || !kept.element) return null;
  return <Fragment key={kept.generation}>{cloneElement(kept.element, { closing: !open })}</Fragment>;
}

/**
 * True while a surface should still be shown. Once `open` goes false it stays true for `exitMs`,
 * the length of the fade-out, then turns false so the surface can unmount.
 */
function useLingering(open: boolean, exitMs: number): boolean {
  const [lingering, setLingering] = useState(open);
  useEffect(() => {
    if (open) {
      // Ported from engineering's lingering hook: the lingering state mirrors the open prop it
      // lingers for; engineering's lint config does not enable react-hooks/set-state-in-effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLingering(true);
      return;
    }
    const timer = setTimeout(() => setLingering(false), exitMs);
    return () => clearTimeout(timer);
  }, [open, exitMs]);
  return lingering;
}