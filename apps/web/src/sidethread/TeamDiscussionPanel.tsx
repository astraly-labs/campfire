import type { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  SideThreadMessageId,
  type SideThreadMessage,
  type SideThreadPostAttachment,
  type SideThreadQuotedExcerpt,
} from "@t3tools/contracts/collaboration";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { sideThreadIdForThread } from "@t3tools/shared/sideThread";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpIcon,
  CornerUpLeftIcon,
  ImageIcon,
  LinkIcon,
  PencilIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useAssetUrls } from "~/assets/assetUrls";
import { cn, randomUUID } from "~/lib/utils";
import { CollaborationAvatar } from "../collaboration/CollaborationAvatar";
import {
  focusTeamDiscussionInput,
  useThreadCollaboration,
  type CollaborationContext,
} from "../collaboration/threadCollaborationContext";
import { useTimelineMessageRevealStore } from "../components/chat/timelineMessageReveal";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useClientSettings } from "../hooks/useSettings";
import { notifyPresenceTyping } from "../presence/presence";
import { useQuietThreadShells } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { GifAttachmentInline } from "./GifAttachmentInline";
import { GifPicker } from "./GifPicker";
import { giphyAttachment } from "./giphyClient";
import { SideThreadComposerInput } from "./SideThreadComposerInput";
import {
  linkedThreadForText,
  mentionedTeammates,
  type PickedThreadLink,
} from "./sideThreadComposerTriggers";
import { readImage, withAddedAttachments } from "./sideThreadImages";
import { SideThreadPendingQuote, SideThreadQuoteCard } from "./SideThreadQuoteCard";
import { sideThreadMessageTimestamp } from "./sideThreadTimestamp";

const QUICK_REACTIONS = ["👍", "❤️", "👀", "🎉"] as const;

/** The side panel's team discussion tab, for the thread whose collaboration context holds it. */
export function TeamDiscussionPanel(props: { readonly visible: boolean }) {
  const context = useThreadCollaboration();
  return context ? <TeamDiscussion context={context} visible={props.visible} /> : null;
}

function MessageTime(props: {
  readonly message: SideThreadMessage;
  readonly timestampFormat: TimestampFormat;
  readonly className: string;
}) {
  const { label, title } = sideThreadMessageTimestamp(
    props.message,
    props.timestampFormat,
    undefined,
    useMessages(),
  );
  return (
    <Tooltip>
      <TooltipTrigger
        render={<time dateTime={props.message.createdAt} className={props.className} />}
      >
        {label}
      </TooltipTrigger>
      <TooltipPopup>{title}</TooltipPopup>
    </Tooltip>
  );
}

function MessageAction(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={props.onClick}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

function TeamDiscussion({
  context,
  visible,
}: {
  readonly context: CollaborationContext;
  readonly visible: boolean;
}) {
  const { threadRef, projection, team, draft, setDraft, draftQuote: quote } = context;
  const { setDraftQuote: onQuoteChange } = context;
  const { environmentId, threadId } = threadRef;
  const currentSubject = team.current?.subject ?? null;
  const gt = useGT();
  const anchorMessageId = quote?.messageId ?? null;
  const sideThreadId = sideThreadIdForThread(threadId);
  const sideThread =
    (projection.sideThreads ?? []).find((entry) => entry.id === sideThreadId) ?? null;
  const parentMessages = new Map(
    projection.messages.map((message) => [message.id, message] as const),
  );
  const allThreads = useQuietThreadShells();
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const create = useAtomCommand(threadEnvironment.createSideThread, {
    reportDefect: false,
    reportFailure: false,
  });
  const post = useAtomCommand(threadEnvironment.postSideThreadMessage, {
    reportDefect: false,
    reportFailure: false,
  });
  const react = useAtomCommand(threadEnvironment.reactToSideThreadMessage, {
    reportDefect: false,
    reportFailure: false,
  });
  const edit = useAtomCommand(threadEnvironment.editSideThreadMessage, {
    reportDefect: false,
    reportFailure: false,
  });
  const markRead = useAtomCommand(threadEnvironment.markSideThreadRead, {
    reportDefect: false,
    reportFailure: false,
  });
  const createPending = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<ReadonlyArray<SideThreadPostAttachment>>([]);
  const [gifPickerOpen, setGifPickerOpen] = useState(false);
  const [threadLinks, setThreadLinks] = useState<ReadonlyArray<PickedThreadLink>>([]);
  const threadTitles = new Map(
    allThreads.flatMap((candidate) =>
      candidate.environmentId === environmentId ? [[candidate.id, candidate.title] as const] : [],
    ),
  );
  const revealQuote = (messageId: MessageId, excerpt: SideThreadQuotedExcerpt | undefined) => {
    useTimelineMessageRevealStore
      .getState()
      .reveal(scopedThreadKey(scopeThreadRef(environmentId, threadId)), messageId, excerpt);
  };
  const openThread = (linkedThreadId: ThreadId) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, linkedThreadId)),
    });
  };

  const imageAttachmentIds =
    sideThread?.messages.flatMap((message) =>
      (message.attachments ?? []).flatMap((attachment) =>
        attachment.type === "image" ? [attachment.id] : [],
      ),
    ) ?? [];
  const imageUrls = useAssetUrls(
    environmentId,
    imageAttachmentIds.map((attachmentId) => ({ _tag: "attachment", attachmentId })),
  );
  const imageUrlById = new Map(
    imageAttachmentIds.flatMap((id, index) =>
      imageUrls[index] ? [[id, imageUrls[index]!] as const] : [],
    ),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Creates the discussion on the server when the shown tab finds none.
  useEffect(() => {
    if (!visible || sideThread !== null) {
      // oxlint-disable-next-line react/set-state-in-effect -- A discussion update from the server supersedes the last error.
      if (sideThread !== null) setError(null);
      return;
    }
    if (createPending.current === sideThreadId) return;
    createPending.current = sideThreadId;
    void create({
      environmentId,
      input: {
        threadId,
        sideThreadId,
        ...(anchorMessageId !== null ? { anchorMessageId } : {}),
      },
    }).then((result) => {
      createPending.current = null;
      if (result._tag === "Failure") {
        const cause = squashAtomCommandFailure(result);
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    });
  }, [anchorMessageId, create, environmentId, visible, sideThread, sideThreadId, threadId]);

  const latestMessageAt = sideThread?.messages.at(-1)?.createdAt ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tells the server what this person has read as messages arrive in the shown tab.
  useEffect(() => {
    if (!visible || !sideThread || !latestMessageAt || !currentSubject) return;
    const previous = (sideThread.readBy ?? []).find(
      (marker) => marker.user.subject === currentSubject,
    );
    if (previous && previous.lastReadAt >= latestMessageAt) return;
    void markRead({
      environmentId,
      input: { threadId, sideThreadId, lastReadAt: latestMessageAt },
    });
  }, [
    currentSubject,
    environmentId,
    latestMessageAt,
    markRead,
    visible,
    sideThread,
    sideThreadId,
    threadId,
  ]);

  const addImages = (files: ReadonlyArray<File>) => {
    void Promise.all(files.map(readImage))
      .then((images) => setAttachments((current) => withAddedAttachments(current, images)))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
  };

  const clearComposer = () => {
    setDraft("");
    setReplyToId(null);
    setEditingId(null);
    setAttachments([]);
    setGifPickerOpen(false);
    setThreadLinks([]);
  };

  const send = async () => {
    const text = draft.trim();
    if (!sideThread || sending) return;
    if (editingId !== null) {
      if (!text) return;
      setSending(true);
      const result = await edit({
        environmentId,
        input: {
          threadId,
          sideThreadId,
          messageId: SideThreadMessageId.make(editingId),
          text,
        },
      });
      setSending(false);
      if (result._tag === "Success") clearComposer();
      else setError(String(squashAtomCommandFailure(result)));
      return;
    }

    if (!text && attachments.length === 0) return;
    setSending(true);
    setError(null);
    const mentions = mentionedTeammates(text, team.members);
    const linkedThreadId = linkedThreadForText(text, threadLinks);
    const result = await post({
      environmentId,
      input: {
        threadId,
        sideThreadId,
        messageId: SideThreadMessageId.make(randomUUID()),
        text,
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(quote !== null ? { quotedMessageId: quote.messageId } : {}),
        ...(quote?.excerpt ? { quotedExcerpt: quote.excerpt } : {}),
        ...(replyToId !== null
          ? { replyToSideThreadMessageId: SideThreadMessageId.make(replyToId) }
          : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(linkedThreadId !== null
          ? { linkedRef: { kind: "agent-thread" as const, threadId: linkedThreadId } }
          : {}),
      },
    });
    setSending(false);
    if (result._tag === "Success") {
      clearComposer();
      onQuoteChange(null);
    } else setError(String(squashAtomCommandFailure(result)));
  };

  const toggleReaction = (messageId: SideThreadMessage["id"], emoji: string) =>
    void react({
      environmentId,
      input: { threadId, sideThreadId, messageId, emoji },
    });

  const canSend =
    sideThread !== null && !sending && (draft.trim().length > 0 || attachments.length > 0);
  const messages = sideThread?.messages ?? [];
  const replyTarget = messages.find((candidate) => candidate.id === replyToId);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Reversed so the browser keeps the newest message in view as messages arrive. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto">
        <div className={cn("flex flex-col px-3 py-3", messages.length === 0 ? "my-auto" : null)}>
          {!sideThread ? (
            <p className="px-1 text-sm text-muted-foreground">
              <T>Opening discussion…</T>
            </p>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
              <UsersIcon aria-hidden className="size-5 text-muted-foreground" />
              <p className="text-sm font-medium">
                <T>Talk it over with your team</T>
              </p>
              <p className="text-xs text-muted-foreground">
                <T>
                  Messages here go to your teammates, not the agent. Quote an agent reply with
                  Discuss under it.
                </T>
              </p>
            </div>
          ) : (
            messages.map((message, index) => {
              const previous = messages[index - 1];
              const continuesPrevious =
                previous?.author.subject === message.author.subject &&
                !message.replyToSideThreadMessageId &&
                Date.parse(message.createdAt) - Date.parse(previous.createdAt) < 5 * 60_000;
              const reply = message.replyToSideThreadMessageId
                ? messages.find((candidate) => candidate.id === message.replyToSideThreadMessageId)
                : null;
              const quotedMessageId = message.quotedMessageId;
              const quoted = quotedMessageId ? parentMessages.get(quotedMessageId) : undefined;
              const own = message.author.subject === currentSubject;
              const linkedThreadId = message.linkedRef?.threadId;
              return (
                <div
                  key={message.id}
                  tabIndex={-1}
                  className={cn(
                    "group/message relative -mx-1.5 flex gap-2.5 rounded-lg px-1.5 py-0.5 outline-none hover:bg-accent/40 has-[:focus-visible]:bg-accent/40",
                    continuesPrevious ? null : "mt-3 first:mt-0",
                    editingId === message.id ? "bg-accent/40" : null,
                  )}
                >
                  <div className="flex w-6 shrink-0 justify-center pt-0.5">
                    {continuesPrevious ? null : (
                      <CollaborationAvatar user={message.author} size="sm" labelPrefix="Sent by" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    {continuesPrevious ? null : (
                      <div className="flex items-baseline gap-2">
                        <span className="truncate text-sm font-medium">
                          {message.author.displayName}
                        </span>
                        <MessageTime
                          message={message}
                          timestampFormat={timestampFormat}
                          className="shrink-0 text-2xs text-muted-foreground"
                        />
                      </div>
                    )}
                    {reply ? (
                      <div className="mt-0.5 flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
                        <CornerUpLeftIcon aria-hidden className="size-3 shrink-0" />
                        <span className="truncate">
                          {reply.author.displayName}: {reply.text || gt`attachment`}
                        </span>
                      </div>
                    ) : null}
                    {quotedMessageId && (quoted || message.quotedExcerpt) ? (
                      <div className="mt-1">
                        <SideThreadQuoteCard
                          excerpt={message.quotedExcerpt}
                          source={quoted}
                          timestampFormat={timestampFormat}
                          onReveal={() => revealQuote(quotedMessageId, message.quotedExcerpt)}
                        />
                      </div>
                    ) : null}
                    {message.text ? (
                      <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                        {message.text}
                      </p>
                    ) : null}
                    {(message.attachments ?? []).map((attachment) =>
                      attachment.type === "gif" ? (
                        <GifAttachmentInline key={attachment.url} attachment={attachment} />
                      ) : imageUrlById.get(attachment.id) ? (
                        <img
                          key={attachment.id}
                          src={imageUrlById.get(attachment.id)!}
                          alt={attachment.name}
                          className="mt-1.5 max-h-56 rounded-lg object-contain"
                        />
                      ) : null,
                    )}
                    {linkedThreadId ? (
                      <div className="mt-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="max-w-full"
                          disabled={!threadTitles.has(linkedThreadId)}
                          onClick={() => openThread(linkedThreadId)}
                        >
                          <LinkIcon />
                          <span className="truncate">
                            {threadTitles.has(linkedThreadId)
                              ? threadTitles.get(linkedThreadId)
                              : gt`Linked agent thread is unavailable`}
                          </span>
                        </Button>
                      </div>
                    ) : null}
                    {message.reactions?.length ? (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {message.reactions.map((reaction) => {
                          const reactors = reaction.users
                            .map((user) => user.displayName)
                            .join(", ");
                          const mine = reaction.users.some(
                            (user) => user.subject === currentSubject,
                          );
                          return (
                            <Tooltip key={reaction.emoji}>
                              <TooltipTrigger
                                render={
                                  <button
                                    type="button"
                                    aria-pressed={mine}
                                    className={cn(
                                      "inline-flex h-5 items-center gap-1 rounded-full border px-1.5 text-xs tabular-nums",
                                      mine
                                        ? "border-primary/40 bg-primary/10 text-foreground"
                                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                                    )}
                                    aria-label={gt`${{ emoji: reaction.emoji }} from ${{ names: reactors }}`}
                                    onClick={() => toggleReaction(message.id, reaction.emoji)}
                                  />
                                }
                              >
                                {reaction.emoji} {reaction.users.length}
                              </TooltipTrigger>
                              <TooltipPopup>{reactors}</TooltipPopup>
                            </Tooltip>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                  {/* Shown only on the hovered or focused message, so a quiet thread reads as
                      text. Touch screens cannot hover, so a tap focuses the message instead. */}
                  <div className="pointer-events-none absolute -top-3 right-1.5 z-10 flex items-center gap-px rounded-lg border bg-popover p-0.5 opacity-0 shadow-xs group-hover/message:pointer-events-auto group-hover/message:opacity-100 group-has-[:focus-visible]/message:pointer-events-auto group-has-[:focus-visible]/message:opacity-100">
                    {QUICK_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        aria-label={gt`React with ${{ emoji }}`}
                        className="rounded-md px-1 py-0.5 text-xs hover:bg-accent"
                        onClick={() => toggleReaction(message.id, emoji)}
                      >
                        {emoji}
                      </button>
                    ))}
                    <MessageAction
                      label={gt({ context: "verb, button on a team message" })`Reply`}
                      onClick={() => {
                        setReplyToId(message.id);
                        setEditingId(null);
                        focusTeamDiscussionInput();
                      }}
                    >
                      <CornerUpLeftIcon className="size-3.5" />
                    </MessageAction>
                    {own ? (
                      <MessageAction
                        label={gt({ context: "verb, button on a team message" })`Edit`}
                        onClick={() => {
                          setEditingId(message.id);
                          setReplyToId(null);
                          setDraft(message.text);
                          focusTeamDiscussionInput();
                        }}
                      >
                        <PencilIcon className="size-3.5" />
                      </MessageAction>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
      {sideThread?.archivedAt ? (
        <p className="m-3 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          <T>This discussion is archived.</T>
        </p>
      ) : (
        <div className="flex flex-col gap-1.5 px-3 pb-3">
          {error ? <p className="px-1 text-xs text-destructive">{error}</p> : null}
          {quote && editingId === null ? (
            <SideThreadPendingQuote
              quote={quote}
              source={parentMessages.get(quote.messageId)}
              onRemove={() => onQuoteChange(null)}
            />
          ) : null}
          {replyToId || editingId ? (
            <div className="flex items-center gap-2 rounded-lg bg-muted px-2 py-1 text-xs text-muted-foreground">
              {editingId ? (
                <PencilIcon aria-hidden className="size-3" />
              ) : (
                <CornerUpLeftIcon aria-hidden className="size-3" />
              )}
              <span className="min-w-0 flex-1 truncate">
                {editingId
                  ? gt`Editing message`
                  : gt`Replying to ${{ name: replyTarget?.author.displayName ?? "" }}`}
              </span>
              <button
                type="button"
                aria-label={gt`Cancel`}
                className="hover:text-foreground"
                onClick={() => {
                  if (editingId) setDraft("");
                  setReplyToId(null);
                  setEditingId(null);
                }}
              >
                <XIcon className="size-3" />
              </button>
            </div>
          ) : null}
          {attachments.length > 0 ? (
            <div className="flex items-center gap-2 rounded-lg bg-muted px-2 py-1 text-xs text-muted-foreground">
              <ImageIcon aria-hidden className="size-3" />
              <span className="min-w-0 flex-1 truncate">
                {gt`${{ count: attachments.length }} attachment(s)`}
              </span>
              <button
                type="button"
                aria-label={gt`Remove attachments`}
                className="hover:text-foreground"
                onClick={() => setAttachments([])}
              >
                <XIcon className="size-3" />
              </button>
            </div>
          ) : null}
          <SideThreadComposerInput
            value={draft}
            onValueChange={(value) => {
              setDraft(value);
              notifyPresenceTyping(environmentId, threadId);
            }}
            onSubmit={() => void send()}
            suggestionsEnabled={editingId === null}
            environmentId={environmentId}
            threadId={threadId}
            team={team.members}
            currentSubject={currentSubject}
            onPasteImages={editingId === null ? addImages : undefined}
            onThreadLinkPicked={(link) =>
              setThreadLinks((current) => [
                ...current.filter((entry) => entry.threadId !== link.threadId),
                link,
              ])
            }
            footer={
              <>
                {editingId ? null : (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(event) => {
                        addImages([...(event.target.files ?? [])]);
                        event.target.value = "";
                      }}
                    />
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={gt`Attach images`}
                            onClick={() => fileInputRef.current?.click()}
                          />
                        }
                      >
                        <ImageIcon />
                      </TooltipTrigger>
                      <TooltipPopup>
                        <T>Attach images</T>
                      </TooltipPopup>
                    </Tooltip>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-expanded={gifPickerOpen}
                      onClick={() => setGifPickerOpen((current) => !current)}
                    >
                      <T>GIF</T>
                    </Button>
                    <GifPicker
                      open={gifPickerOpen}
                      onClose={() => setGifPickerOpen(false)}
                      onPick={(gif) => {
                        setAttachments((current) => [
                          ...current.filter((attachment) => attachment.type !== "gif"),
                          giphyAttachment(gif),
                        ]);
                        setGifPickerOpen(false);
                      }}
                    />
                  </>
                )}
                <Button
                  type="button"
                  size="icon-sm-pill"
                  className="ml-auto"
                  aria-label={editingId ? gt`Save` : gt`Send`}
                  disabled={!canSend}
                  onClick={() => void send()}
                >
                  {editingId ? <PencilIcon /> : <ArrowUpIcon />}
                </Button>
              </>
            }
          />
        </div>
      )}
    </div>
  );
}
