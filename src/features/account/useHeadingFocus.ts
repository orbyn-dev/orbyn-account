import { useEffect, type RefObject } from "react";

/**
 * The journey rule “on success, move focus to the new heading”: after a screen changes state
 * (a successful action, a failed attempt, a new step) its heading takes focus, so assistive
 * tech reads the new screen from the top instead of the control that has just gone.
 */
export function useHeadingFocus(scope: RefObject<HTMLElement | null>, change: unknown): void {
  useEffect(() => {
    const heading = scope.current?.querySelector<HTMLElement>("h1, h2");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [scope, change]);
}
