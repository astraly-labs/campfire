import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { T, useGT } from "gt-react";
import { MessageCircleIcon } from "lucide-react";
import type { MessageId, OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { sideThreadIdForThread } from "@t3tools/shared/sideThread";
import { useGoogleTeam } from "./googleTeam";
import { SideThreadDrawer } from "../sidethread/SideThreadDrawer";
import { TakeALookButton } from "../sidethread/TakeALookButton";
import {
  sideThreadDraftQuoteFromCitation,
  type SideThreadDraftQuote,
} from "../sidethread/sideThreadQuote";
import { useSideThreadUiStore } from "../sidethread/sideThreadUiStore";
import { AssistantSelectionToolbar } from "../components/chat/AssistantSelectionToolbar";
import { PresenceAvatarStack } from "../presence/PresenceAvatarStack";
import { useThreadPresence } from "../presence/presence";
import { Button } from "../components/ui/button";
import {
  ThreadCollaborationContext,
  useThreadCollaboration,
  type CollaborationContext,
} from "./threadCollaborationContext";

export function ThreadCollaborationProvider(props: {
  readonly thread: EnvironmentThreadShell;
  readonly projection: Pick<OrchestrationV2ThreadProjection, "sideThreads" | "messages"> | null;
  readonly children: ReactNode;
}) {
  const { thread, projection } = props;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const team = useGoogleTeam(thread.environmentId);
  const [discussionOpen, setDiscussionOpen] = useState(false);
  // Like the draft text, a pending quote outlives closing the drawer.
  const [draftQuote, setDraftQuote] = useState<SideThreadDraftQuote | null>(null);
  const requestedThreadKey = useSideThreadUiStore((state) => state.requestedThreadKey);
  const consumeRequest = useSideThreadUiStore((state) => state.consumeOpenRequest);
  const threadKey = scopedThreadKey(threadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Consumes a one-shot open request that the inbox or a notification left in the store.
  useEffect(() => {
    if (requestedThreadKey !== threadKey) return;
    // oxlint-disable-next-line react/set-state-in-effect -- The request is consumed with the open it causes.
    setDiscussionOpen(true);
    consumeRequest(threadKey);
  }, [requestedThreadKey, threadKey, consumeRequest]);
  const sideThread = projection?.sideThreads?.find(
    (entry) => entry.id === sideThreadIdForThread(thread.id),
  );
  const latest = sideThread?.messages.at(-1);
  const readAt = sideThread?.readBy?.find(
    (marker) => marker.user.subject === team.current?.subject,
  )?.lastReadAt;
  const unread =
    !discussionOpen &&
    latest !== undefined &&
    team.current !== null &&
    latest.author.subject !== team.current.subject &&
    (readAt === undefined || latest.createdAt > readAt);
  const context: CollaborationContext = {
    threadRef,
    team,
    unread,
    messageCount: sideThread?.messages.length ?? 0,
    open: (messageId) => {
      if (messageId) setDraftQuote({ messageId, excerpt: null });
      setDiscussionOpen(true);
    },
    quote: (citation) => {
      setDraftQuote(sideThreadDraftQuoteFromCitation(citation));
      setDiscussionOpen(true);
    },
  };
  return (
    <ThreadCollaborationContext value={projection ? context : null}>
      {props.children}
      {projection ? (
        <SideThreadDrawer
          environmentId={thread.environmentId}
          threadId={thread.id}
          thread={projection}
          team={team.members}
          currentSubject={team.current?.subject ?? null}
          open={discussionOpen}
          quote={draftQuote}
          onQuoteChange={setDraftQuote}
          onClose={() => setDiscussionOpen(false)}
        />
      ) : null}
    </ThreadCollaborationContext>
  );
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
        aria-label={context.unread ? gt("Open unread team discussion") : gt("Open team discussion")}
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
  if (!props.onCite && !onQuoteInDiscussion) return null;
  return <AssistantSelectionToolbar {...props} onQuoteInDiscussion={onQuoteInDiscussion} />;
}
