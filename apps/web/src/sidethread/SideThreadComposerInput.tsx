import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CollaborationUser } from "@t3tools/contracts/collaboration";
import { msg, useGT, useMessages } from "gt-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";

import {
  ComposerCommandMenu,
  composerSuggestionOptionId,
  type ComposerCommandItem,
} from "../components/chat/ComposerCommandMenu";
import {
  nudgeComposerMenuItemId,
  resolveComposerMenuActiveItemId,
} from "../components/chat/composerMenuHighlight";
import { ComposerSurface } from "../components/chat/ComposerSurface";
import { useDismissibleTrigger } from "../components/chat/useComposerTriggerState";
import { extendReplacementRangeForTrailingSpace, replaceTextRange } from "../composer-logic";
import { useTheme } from "../hooks/useTheme";
import { useVisibleThreadShells } from "../state/entities";
import {
  detectSideThreadTrigger,
  matchMentionItems,
  matchThreadLinkItems,
  suggestionToken,
  type PickedThreadLink,
  type SideThreadSuggestionItem,
  type SideThreadTrigger,
} from "./sideThreadComposerTriggers";
import { imageFiles } from "./sideThreadImages";

const MENU_COPY = {
  mention: { listLabel: msg`Teammates`, emptyState: msg`No matching teammates.` },
  thread: { listLabel: msg`Agent threads`, emptyState: msg`No matching active agent threads.` },
} as const;

/** The side-thread textarea, with `@` teammate and `#` agent-thread suggestions. */
export function SideThreadComposerInput(props: {
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly onSubmit: () => void;
  /** Off while editing a sent message: an edit cannot change its mentions or link. */
  readonly suggestionsEnabled: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly team: ReadonlyArray<CollaborationUser>;
  readonly currentSubject: string | null;
  readonly onThreadLinkPicked: (link: PickedThreadLink) => void;
  /** Receives pasted images; without it an image paste falls through to the browser. */
  readonly onPasteImages: ((files: ReadonlyArray<File>) => void) | undefined;
  /** Shown inside the composer card, under the text: the attach buttons and Send. */
  readonly footer: ReactNode;
}) {
  const { value, onValueChange, onSubmit, environmentId, threadId, team, currentSubject } = props;
  const gt = useGT();
  const m = useMessages();
  const listId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const { resolvedTheme } = useTheme();
  const [focused, setFocused] = useState(false);
  const { trigger, setTrigger, dismissTrigger } = useDismissibleTrigger<SideThreadTrigger>(
    () => null,
  );
  const [highlight, setHighlight] = useState<{
    readonly itemId: string | null;
    readonly searchKey: string | null;
  }>({ itemId: null, searchKey: null });

  const activeTrigger = props.suggestionsEnabled && focused ? trigger : null;
  // Subscribe to every thread shell only while the `#` menu needs them.
  const threads = useVisibleThreadShells(activeTrigger?.kind === "thread");
  const matchItems = (): SideThreadSuggestionItem[] => {
    if (activeTrigger === null) return [];
    return activeTrigger.kind === "mention"
      ? matchMentionItems({ team, currentSubject, query: activeTrigger.query })
      : matchThreadLinkItems({
          threads,
          environmentId,
          excludeThreadId: threadId,
          resolve: m,
          query: activeTrigger.query,
        });
  };
  const items = matchItems();
  const searchKey = activeTrigger ? `${activeTrigger.kind}:${activeTrigger.query}` : null;
  const activeItemId = resolveComposerMenuActiveItemId({
    items,
    highlightedItemId: highlight.itemId,
    currentSearchKey: searchKey,
    highlightedSearchKey: highlight.searchKey,
  });

  const syncTrigger = (textarea: HTMLTextAreaElement) => {
    setTrigger(
      textarea.selectionStart === textarea.selectionEnd
        ? detectSideThreadTrigger(textarea.value, textarea.selectionStart)
        : null,
    );
  };

  const pick = (item: ComposerCommandItem) => {
    const textarea = textareaRef.current;
    if (!activeTrigger || !textarea || (item.type !== "mention" && item.type !== "thread")) return;
    const replacement = suggestionToken(item);
    const next = replaceTextRange(
      value,
      activeTrigger.rangeStart,
      extendReplacementRangeForTrailingSpace(value, activeTrigger.rangeEnd, replacement),
      replacement,
    );
    if (item.type === "thread") {
      props.onThreadLinkPicked({ threadId: item.thread.threadId, title: item.label });
    }
    // Commit the text before moving the caret, or React resets it on the next render.
    flushSync(() => onValueChange(next.text));
    textarea.focus();
    textarea.setSelectionRange(next.cursor, next.cursor);
    setTrigger(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (activeTrigger && !event.nativeEvent.isComposing) {
      if (event.key === "Escape") {
        event.preventDefault();
        // Escape closes the menu only, not whatever holds the composer.
        event.stopPropagation();
        dismissTrigger(activeTrigger);
        return;
      }
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && items.length > 0) {
        event.preventDefault();
        setHighlight({
          itemId: nudgeComposerMenuItemId(items, activeItemId, event.key),
          searchKey,
        });
        return;
      }
      const activeItem = items.find((item) => item.id === activeItemId);
      const picks =
        (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.shiftKey) ||
        (event.key === "Tab" && !event.shiftKey);
      if (activeItem && picks) {
        event.preventDefault();
        pick(activeItem);
        return;
      }
    }
    // Enter sends as in the agent composer; Shift+Enter starts a new line.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      setTrigger(null);
      onSubmit();
    }
  };

  return (
    <div ref={composerRef} className="relative">
      {activeTrigger ? (
        // Tucked behind the card's top edge like the agent composer's menu drawer.
        <div className="absolute inset-x-3 bottom-full z-10 -mb-[calc(1rem+1px)]">
          <ComposerCommandMenu
            listId={listId}
            composerFormRef={composerRef}
            items={items}
            resolvedTheme={resolvedTheme}
            isLoading={false}
            triggerKind={null}
            listLabel={m(MENU_COPY[activeTrigger.kind].listLabel)}
            emptyStateText={m(MENU_COPY[activeTrigger.kind].emptyState)}
            activeItemId={activeItemId}
            onHighlightedItemChange={(itemId) => setHighlight({ itemId, searchKey })}
            onSelect={pick}
            onDismiss={() => setTrigger(null)}
          />
        </div>
      ) : null}
      <ComposerSurface.Shell className="z-20">
        <ComposerSurface.Host>
          <textarea
            ref={textareaRef}
            data-workspace-focus-default
            data-team-discussion-input
            value={value}
            onChange={(event) => {
              onValueChange(event.target.value);
              syncTrigger(event.target);
            }}
            onSelect={(event) => syncTrigger(event.currentTarget)}
            onFocus={(event) => {
              setFocused(true);
              syncTrigger(event.currentTarget);
            }}
            onBlur={() => setFocused(false)}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const images = imageFiles(event.clipboardData.files);
              if (images.length === 0 || !props.onPasteImages) return;
              event.preventDefault();
              props.onPasteImages(images);
            }}
            aria-controls={activeTrigger && items.length > 0 ? listId : undefined}
            aria-activedescendant={
              activeTrigger && activeItemId
                ? composerSuggestionOptionId(listId, activeItemId)
                : undefined
            }
            maxLength={20_000}
            rows={1}
            placeholder={gt`Message the team… @ to mention, # to link a thread`}
            className="relative block max-h-48 min-h-11 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-sm outline-none field-sizing-content placeholder:text-placeholder"
          />
          <div className="relative flex items-center gap-1 px-2 pb-2">{props.footer}</div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  );
}
