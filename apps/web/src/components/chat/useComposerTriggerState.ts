import { useRef, useState } from "react";

import {
  continueComposerTrigger,
  resolveActiveComposerTrigger,
} from "@t3tools/client-runtime/composer-editor/trigger-continuation";
import type { ComposerTrigger } from "../../composer-logic";

interface DismissibleTrigger {
  readonly kind: string;
  readonly rangeStart: number;
}

const isSameTrigger = (a: DismissibleTrigger | null, b: DismissibleTrigger | null) =>
  a !== null && b !== null && a.kind === b.kind && a.rangeStart === b.rangeStart;

/** An open suggestion menu that stays closed for the trigger Escape dismissed. */
export function useDismissibleTrigger<Trigger extends DismissibleTrigger>(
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

  /** After a text edit, with the trigger at the caret. */
  const setTrigger = (candidate: Trigger | null) => {
    if (isSameTrigger(dismissedTriggerRef.current, candidate)) {
      activate(null);
      return;
    }
    dismissedTriggerRef.current = null;
    activate(candidate);
  };

  const dismissTrigger = (candidate: Trigger | null) => {
    dismissedTriggerRef.current = candidate;
    activate(null);
  };

  return {
    trigger,
    activeTriggerRef,
    dismissedTriggerRef,
    activate,
    setTrigger,
    dismissTrigger,
  };
}

/** Edits open suggestions unless Escape dismissed the trigger; caret moves only close, resets can open. */
export function useComposerTriggerState(initialTrigger: () => ComposerTrigger | null) {
  const {
    trigger,
    activeTriggerRef,
    dismissedTriggerRef,
    activate,
    setTrigger: applyEditCandidate,
    dismissTrigger,
  } = useDismissibleTrigger(initialTrigger);
  const lastCaretRef = useRef<{ readonly text: string; readonly cursor: number } | null>(null);

  const setTrigger = (candidate: ComposerTrigger | null) => {
    lastCaretRef.current = null;
    applyEditCandidate(candidate);
  };

  /** After a text edit in the editor, keeping an active `@` search open across spaces. */
  const editTrigger = (text: string, cursor: number, suppressed: boolean) => {
    const active = activeTriggerRef.current;
    const previous = lastCaretRef.current;
    lastCaretRef.current = { text, cursor };
    applyEditCandidate(
      suppressed
        ? null
        : continueComposerTrigger({
            previous:
              previous !== null
                ? { ...previous, trigger: active }
                : active !== null
                  ? { text: null, cursor: active.rangeEnd, trigger: active }
                  : null,
            text,
            cursor,
          }),
    );
  };

  /** After the caret moved without an edit. */
  const followCaret = (text: string, cursor: number, suppressed: boolean) => {
    lastCaretRef.current = { text, cursor };
    const candidate = suppressed
      ? null
      : resolveActiveComposerTrigger(activeTriggerRef.current, text, cursor);
    if (!isSameTrigger(dismissedTriggerRef.current, candidate)) {
      dismissedTriggerRef.current = null;
    }
    activate(candidate);
  };

  /** The trigger at the caret when its menu is the open one, otherwise null. */
  const resolveTrigger = (text: string, cursor: number) =>
    resolveActiveComposerTrigger(activeTriggerRef.current, text, cursor);

  /** Replaces the open trigger once its results settled, unless an edit came first. */
  const settleTrigger = (from: ComposerTrigger | null, to: ComposerTrigger | null) => {
    if (activeTriggerRef.current === from) activate(to);
  };

  const resetTrigger = (candidate: ComposerTrigger | null) => {
    lastCaretRef.current = null;
    dismissedTriggerRef.current = null;
    activate(candidate);
  };

  return {
    trigger,
    setTrigger,
    editTrigger,
    followCaret,
    resolveTrigger,
    settleTrigger,
    dismissTrigger,
    resetTrigger,
  };
}
