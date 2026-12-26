import { useState, type ComponentProps, type ReactNode } from "react";
import { T, useGT } from "gt-react";
import { MessageCircleIcon } from "lucide-react";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sideThreadIdForThread } from "@t3tools/shared/sideThread";
import { useGoogleTeam } from "./googleTeam";
import { TakeALookButton } from "../sidethread/TakeALookButton";
import {
  sideThreadDraftQuoteFromCitation,
  type SideThreadDraftQuote,
} from "../sidethread/sideThreadQuote";
import { AssistantSelectionToolbar } from "../components/chat/AssistantSelectionToolbar";
import { PresenceAvatarStack } from "../presence/PresenceAvatarStack";
import { useThreadPresence } from "../presence/presence";
import { selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { Button } from "../components/ui/button";
import {
  openTeamDiscussion,
  ThreadCollaborationContext,
  useThreadCollaboration,
  type CollaborationContext,
} from "./threadCollaborationContext";

/**
 * Gives a thread's views its team discussion. The discussion itself shows as the side panel's
 * team discussion tab, which reads the draft from here so it survives closing the tab.
 */
export function ThreadCollaborationProvider(props: {
  readonly thread: EnvironmentThreadShell;
  readonly projection: Pick<OrchestrationV2ThreadProjection, "sideThreads" | "messages"> | null;
  readonly children: ReactNode;
}) {
  const { thread, projection } = props;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const team = useGoogleTeam(thread.environmentId);
  const [draft, setDraft] = useState("");
  const [draftQuote, setDraftQuote] = useState<SideThreadDraftQuote | null>(null);
  const discussionShown = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, threadRef) === "team-discussion",
  );
  const sideThread = projection?.sideThreads?.find(
    (entry) => entry.id === sideThreadIdForThread(thread.id),
  );
  const latest = sideThread?.messages.at(-1);
  const readAt = sideThread?.readBy?.find(
    (marker) => marker.user.subject === team.current?.subject,
  )?.lastReadAt;
  const unread =
    !discussionShown &&
    latest !== undefined &&
    team.current !== null &&
    latest.author.subject !== team.current.subject &&
    (readAt === undefined || latest.createdAt > readAt);
  const context: CollaborationContext | null = projection
    ? {
        threadRef,
        projection,
        team,
        unread,
        messageCount: sideThread?.messages.length ?? 0,
        draft,
        setDraft,
        draftQuote,
        setDraftQuote,
        open: (messageId) => {
          if (messageId) setDraftQuote({ messageId, excerpt: null });
          openTeamDiscussion(threadRef);
        },
        quote: (citation) => {
          setDraftQuote(sideThreadDraftQuoteFromCitation(citation));
          openTeamDiscussion(threadRef);
        },
      }
    : null;
  return <ThreadCollaborationContext value={context}>{props.children}</ThreadCollaborationContext>;
}

export function ThreadCollaborationToolbar() {
  const context = useThreadCollaboration();
  return context ? <CollaborationToolbar context={context} /> : null;
}
function CollaborationToolbar({ context }: { readonly context: CollaborationContext }) {
  const gt = useGT();
  const viewers = useThreadPresence(context.threadRef.environmentId, context.threadRef.threadId);
  return (
    <div className="flex shrink-0 items-center gap-1">
      <PresenceAvatarStack viewers={viewers} />
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={context.unread ? gt`Open unread team discussion` : gt`Open team discussion`}
        onClick={() => context.open()}
      >
        <MessageCircleIcon className={context.unread ? "size-4 text-primary" : "size-4"} />
        {context.messageCount > 0 ? (
          <span className="text-3xs">
            {context.messageCount > 99 ? "99+" : context.messageCount}
          </span>
        ) : null}
      </Button>
    </div>
  );
}
export function TeamMessageActions({ messageId }: { readonly messageId: MessageId }) {
  const context = useThreadCollaboration();
  if (!context) return null;
  return (
    <div className="flex items-center gap-1 px-1">
      <Button size="xs" variant="ghost" onClick={() => context.open(messageId)}>
        <MessageCircleIcon className="size-3" />
        <T>Discuss</T>
      </Button>
      <TakeALookButton
        environmentId={context.threadRef.environmentId}
        threadId={context.threadRef.threadId}
        messageId={messageId}
        team={context.team.members}
        currentSubject={context.team.current?.subject ?? null}
        onOpenSideThread={context.open}
      />
    </div>
  );
}
/** The timeline's selection toolbar, with Quote in discussion when the thread has a team discussion. */
export function TeamSelectionToolbar({
  quoteEnabled,
  ...props
}: Omit<ComponentProps<typeof AssistantSelectionToolbar>, "onQuoteInDiscussion"> & {
  readonly quoteEnabled: boolean;
}) {
  const context = useThreadCollaboration();
  const onQuoteInDiscussion = quoteEnabled ? context?.quote : undefined;
  return <AssistantSelectionToolbar {...props} onQuoteInDiscussion={onQuoteInDiscussion} />;
}
