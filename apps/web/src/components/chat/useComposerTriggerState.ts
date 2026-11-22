import { useRef, useState } from "react";

interface DismissibleTrigger {
  readonly kind: string;
  readonly rangeStart: number;
}

const isSameTrigger = (a: DismissibleTrigger | null, b: DismissibleTrigger | null) =>
  a !== null && b !== null && a.kind === b.kind && a.rangeStart === b.rangeStart;

/** Edits open suggestions unless Escape dismissed the trigger; caret moves only close, resets can open. */
export function useComposerTriggerState<Trigger extends DismissibleTrigger>(
  initialTrigger: () => Trigger | null,
) {
  const [trigger, setActiveTrigger] = useState(initialTrigger);
  // Key handlers read this before React commits the state.
  const activeTriggerRef = useRef(trigger);
  const dismissedTriggerRef = useRef<Trigger | null>(null);

  const activate = (next: Trigger | null) => {
    activeTriggerRef.current = next;
    setActiveTrigger(next);
  };

  /** The trigger at the caret when its menu is the open one, otherwise null. */
  const resolveTrigger = (candidate: Trigger | null) =>
    isSameTrigger(activeTriggerRef.current, candidate) ? candidate : null;

  /** After a text edit, with the trigger at the caret. */
  const setTrigger = (candidate: Trigger | null) => {
    if (isSameTrigger(dismissedTriggerRef.current, candidate)) {
      activate(null);
      return;
    }
    dismissedTriggerRef.current = null;
    activate(candidate);
  };

  /** After the caret moved without an edit, with the trigger at the caret. */
  const followCaret = (candidate: Trigger | null) => {
    if (!isSameTrigger(dismissedTriggerRef.current, candidate)) {
      dismissedTriggerRef.current = null;
    }
    activate(resolveTrigger(candidate));
  };

  const dismissTrigger = (candidate: Trigger | null) => {
    dismissedTriggerRef.current = candidate;
    activate(null);
  };

  const resetTrigger = (candidate: Trigger | null) => {
    dismissedTriggerRef.current = null;
    activate(candidate);
  };

  return { trigger, setTrigger, followCaret, resolveTrigger, dismissTrigger, resetTrigger };
}
