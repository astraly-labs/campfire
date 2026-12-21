import { T, useGT, useMessages, Var } from "gt-react";
import { AtSignIcon, BellIcon, CheckCheckIcon, CheckIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { CollaborationAvatar } from "../collaboration/CollaborationAvatar";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { ScrollArea } from "../components/ui/scroll-area";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  countUnreadTeamInboxItems,
  teamInboxSections,
  type TeamInboxFilter,
  type TeamInboxItem,
} from "./teamInbox";

/** The team inbox: what is new first, then what was read, as one list to scan. */
export function TeamInboxView({
  items,
  onOpen,
  onMarkRead,
  onEnableNotifications,
}: {
  readonly items: ReadonlyArray<TeamInboxItem>;
  readonly onOpen: (item: TeamInboxItem) => void;
  readonly onMarkRead: (items: ReadonlyArray<TeamInboxItem>) => Promise<void>;
  /** Asks for the notification permission, or null once the person has answered. */
  readonly onEnableNotifications: (() => void) | null;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState<TeamInboxFilter>("all");
  const [marking, setMarking] = useState(false);
  const unreadCount = countUnreadTeamInboxItems(items);
  const sections = teamInboxSections(items, filter);
  const empty = sections.unread.length === 0 && sections.read.length === 0;

  const markAllRead = async () => {
    setMarking(true);
    await onMarkRead(items.filter((item) => item.unread));
    setMarking(false);
  };
  const rows = (list: ReadonlyArray<TeamInboxItem>) =>
    list.map((item) => (
      <TeamInboxRow
        key={`${item.thread.environmentId}:${item.thread.id}`}
        item={item}
        onOpen={() => onOpen(item)}
        onMarkRead={() => void onMarkRead([item])}
      />
    ));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="truncate text-sm font-medium">
          <T>Inbox</T>
        </h1>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {onEnableNotifications ? (
            <Button size="xs" variant="ghost" onClick={onEnableNotifications}>
              <BellIcon />
              <span className="max-sm:sr-only">
                <T>Enable notifications</T>
              </span>
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            disabled={unreadCount === 0 || marking}
            onClick={() => void markAllRead()}
          >
            <CheckCheckIcon />
            <span className="max-sm:sr-only">
              <T>Mark all read</T>
            </span>
          </Button>
        </div>
      </WorkspacePageHeader>

      {items.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              <T>No team messages yet</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Mentions and activity from discussions you participate in will appear here.</T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="mx-auto flex w-full max-w-3xl flex-col px-2 pt-4 pb-10 sm:px-4">
            <div className="px-3">
              <ToggleGroup
                aria-label={gt`Filter messages`}
                value={[filter]}
                onValueChange={(next) => {
                  const value = next[0];
                  if (value === "all" || value === "unread" || value === "mentions") {
                    setFilter(value);
                  }
                }}
              >
                <Toggle value="all">{gt({ context: "inbox filter" })`All`}</Toggle>
                <Toggle value="unread">
                  {gt({ context: "inbox filter" })`Unread`}
                  {unreadCount > 0 ? (
                    <Badge size="sm">{unreadCount > 99 ? "99+" : unreadCount}</Badge>
                  ) : null}
                </Toggle>
                <Toggle value="mentions">{gt({ context: "inbox filter" })`Mentions`}</Toggle>
              </ToggleGroup>
            </div>
            {empty ? (
              <p className="px-3 py-16 text-center text-sm text-muted-foreground">
                {filter === "unread" ? (
                  <T>You're all caught up.</T>
                ) : (
                  <T>No one has mentioned you yet.</T>
                )}
              </p>
            ) : null}
            {sections.unread.length > 0 ? (
              <TeamInboxSection title={gt({ context: "inbox section, unread messages" })`New`}>
                {rows(sections.unread)}
              </TeamInboxSection>
            ) : null}
            {sections.read.length > 0 ? (
              <TeamInboxSection title={gt({ context: "inbox section, read messages" })`Earlier`}>
                {rows(sections.read)}
              </TeamInboxSection>
            ) : null}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}

function TeamInboxSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="mt-5">
      <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

function TeamInboxRow({
  item,
  onOpen,
  onMarkRead,
}: {
  readonly item: TeamInboxItem;
  readonly onOpen: () => void;
  readonly onMarkRead: () => void;
}) {
  const gt = useGT();
  const author = item.preview.author.displayName;
  const strong = item.unread ? "font-semibold" : undefined;
  const title = item.thread.title;
  return (
    <li className="group/inbox-row relative flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-accent/60 has-[[data-inbox-open]:focus-visible]:ring-2 has-[[data-inbox-open]:focus-visible]:ring-ring has-[[data-inbox-open]:focus-visible]:ring-inset">
      <span aria-hidden className="relative shrink-0">
        <CollaborationAvatar user={item.preview.author} size="md" />
        {item.isMention ? (
          <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background">
            <AtSignIcon className="size-2.5" />
          </span>
        ) : null}
      </span>
      <div className="min-w-0 flex-1">
        {/* Its ::after covers the row, so the row opens on a click and holds a second button. */}
        <button
          type="button"
          data-inbox-open
          onClick={onOpen}
          className={cn(
            "line-clamp-2 w-full cursor-pointer text-left text-sm wrap-anywhere outline-none after:absolute after:inset-0 sm:line-clamp-1",
            item.unread ? "text-foreground" : "text-foreground/75",
          )}
        >
          {item.unread ? (
            <span className="sr-only">
              <T context="state of an inbox message, read before its text">Unread:</T>{" "}
            </span>
          ) : null}
          {item.fromMe ? (
            <T>
              You in <Var>{title}</Var>
            </T>
          ) : item.isMention ? (
            <T>
              <Var>
                <span className={strong}>{author}</span>
              </Var>{" "}
              mentioned you in{" "}
              <Var>
                <span className={strong}>{title}</span>
              </Var>
            </T>
          ) : (
            <T>
              <Var>
                <span className={strong}>{author}</span>
              </Var>{" "}
              in{" "}
              <Var>
                <span className={strong}>{title}</span>
              </Var>
            </T>
          )}
        </button>
        <p
          className={cn(
            "mt-0.5 truncate text-sm",
            item.unread ? "text-foreground/85" : "text-muted-foreground",
          )}
        >
          {item.preview.text.trim() ||
            (item.preview.hasAttachments
              ? gt`Attachment`
              : gt({ context: "noun, a message without text" })`Message`)}
        </p>
      </div>
      <div className="flex h-5 shrink-0 items-center gap-2 self-start">
        <InboxTime createdAt={item.preview.createdAt} />
        {/* The dot's place turns into the action on hover, so nothing moves. */}
        <span className="relative flex size-6 items-center justify-center">
          {item.unread ? (
            <>
              <span
                aria-hidden
                className="size-2 rounded-full bg-primary group-hover/inbox-row:invisible group-has-[[data-inbox-read]:focus-visible]/inbox-row:invisible pointer-coarse:invisible"
              />
              <span className="absolute inset-0 z-10 flex items-center justify-center opacity-0 group-hover/inbox-row:opacity-100 has-focus-visible:opacity-100 pointer-coarse:opacity-100">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  data-inbox-read
                  aria-label={gt`Mark ${{ title }} as read`}
                  title={gt`Mark as read`}
                  onClick={onMarkRead}
                >
                  <CheckIcon />
                </Button>
              </span>
            </>
          ) : null}
        </span>
      </div>
    </li>
  );
}

// Its own component so the minute tick re-renders the times, not the list. It reads that tick
// because the compiler caches a render-time Date.now() on the timestamp.
function InboxTime({ createdAt }: { readonly createdAt: string }) {
  const m = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  return (
    <time dateTime={createdAt} className="text-xs text-muted-foreground tabular-nums">
      {formatRelativeTimeLabel(createdAt, m, nowMs)}
    </time>
  );
}
