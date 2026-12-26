import { createContext, use } from "react";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { requestWorkspaceFocus } from "../lib/workspaceFocus";
import { useRightPanelStore } from "../rightPanelStore";
import type { SideThreadDraftQuote } from "../sidethread/sideThreadQuote";
import type { useGoogleTeam } from "./googleTeam";

export interface CollaborationContext {
  readonly threadRef: ScopedThreadRef;
  readonly projection: Pick<OrchestrationV2ThreadProjection, "sideThreads" | "messages">;
  readonly team: ReturnType<typeof useGoogleTeam>;
  readonly open: (messageId?: MessageId) => void;
  /** Opens the team discussion with the selected agent text as the draft's quote. */
  readonly quote: (citation: AssistantCitation) => void;
  readonly unread: boolean;
  readonly messageCount: number;
  /** The unsent message, kept by the thread so closing or switching tabs does not lose it. */
  readonly draft: string;
  readonly setDraft: (draft: string) => void;
  /** Attached to the next message sent, then cleared. */
  readonly draftQuote: SideThreadDraftQuote | null;
  readonly setDraftQuote: (quote: SideThreadDraftQuote | null) => void;
}
export const ThreadCollaborationContext = createContext<CollaborationContext | null>(null);
export const useThreadCollaboration = () => use(ThreadCollaborationContext);

/** Shows the thread's team discussion tab in its side panel and puts the caret in its input. */
export function openTeamDiscussion(threadRef: ScopedThreadRef) {
  useRightPanelStore.getState().open(threadRef, "team-discussion");
  focusTeamDiscussionInput();
}

export function focusTeamDiscussionInput() {
  requestWorkspaceFocus({ area: "panel", selector: "[data-team-discussion-input]" });
}
