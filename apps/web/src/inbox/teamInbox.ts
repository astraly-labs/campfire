import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  SideThreadShellMessagePreview,
  SideThreadShellSummary,
} from "@t3tools/contracts/collaboration";

export interface TeamInboxItem {
  readonly thread: EnvironmentThreadShell;
  readonly discussion: SideThreadShellSummary;
  readonly preview: SideThreadShellMessagePreview;
  /** The preview is an unread message that mentions the current person. */
  readonly isMention: boolean;
  readonly unread: boolean;
  /** The preview was written by the current person. */
  readonly fromMe: boolean;
  /** The newest message from someone else that mentions the current person, read or not. */
  readonly latestMention: SideThreadShellMessagePreview | null;
}

export type TeamInboxFilter = "all" | "unread" | "mentions";

function isAfter(left: string, right: string | null): boolean {
  return right === null || left > right;
}

export function deriveTeamInboxItems(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly currentSubject: string | null;
}): ReadonlyArray<TeamInboxItem> {
  if (!input.environmentId || !input.currentSubject) return [];

  const items: TeamInboxItem[] = [];
  for (const thread of input.threads) {
    if (thread.environmentId !== input.environmentId || thread.archivedAt !== null) continue;
    const discussion = thread.teamDiscussion;
    const latestMessage = discussion?.latestMessage;
    if (!discussion || discussion.archivedAt !== null || !latestMessage) continue;

    const participates = discussion.participants.some(
      (participant) => participant.subject === input.currentSubject,
    );
    const latestMention = discussion.latestMentions
      .filter((message) =>
        message.mentions.some((mention) => mention.subject === input.currentSubject),
      )
      .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
    if (!participates && !latestMention) continue;

    const lastReadAt =
      discussion.readBy.find((marker) => marker.user.subject === input.currentSubject)
        ?.lastReadAt ?? null;
    const latestUnread =
      latestMessage.author.subject !== input.currentSubject &&
      isAfter(latestMessage.createdAt, lastReadAt);
    const mentionUnread =
      latestMention !== undefined &&
      latestMention.author.subject !== input.currentSubject &&
      isAfter(latestMention.createdAt, lastReadAt);

    const preview = mentionUnread ? latestMention : latestMessage;
    items.push({
      thread,
      discussion,
      preview,
      isMention: mentionUnread,
      unread: mentionUnread || latestUnread,
      fromMe: preview.author.subject === input.currentSubject,
      latestMention:
        latestMention && latestMention.author.subject !== input.currentSubject
          ? latestMention
          : null,
    });
  }

  return newestFirst(items);
}

function newestFirst(items: ReadonlyArray<TeamInboxItem>): ReadonlyArray<TeamInboxItem> {
  return items.toSorted(
    (left, right) =>
      right.preview.createdAt.localeCompare(left.preview.createdAt) ||
      left.thread.id.localeCompare(right.thread.id),
  );
}

/** What a filter lists, split into what is new and what was read. Mentions show the mention itself. */
export function teamInboxSections(
  items: ReadonlyArray<TeamInboxItem>,
  filter: TeamInboxFilter,
): {
  readonly unread: ReadonlyArray<TeamInboxItem>;
  readonly read: ReadonlyArray<TeamInboxItem>;
} {
  const listed =
    filter === "mentions"
      ? newestFirst(
          items.flatMap((item) =>
            item.latestMention
              ? [
                  {
                    ...item,
                    preview: item.latestMention,
                    isMention: true,
                    // Newer replies do not make a mention that was read new again.
                    unread: item.isMention,
                    fromMe: false,
                  },
                ]
              : [],
          ),
        )
      : items;
  return {
    unread: listed.filter((item) => item.unread),
    read: filter === "unread" ? [] : listed.filter((item) => !item.unread),
  };
}

export function countUnreadTeamInboxItems(items: ReadonlyArray<TeamInboxItem>): number {
  return items.reduce((total, item) => total + Number(item.unread), 0);
}
