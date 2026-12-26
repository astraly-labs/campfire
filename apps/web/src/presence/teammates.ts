import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PresenceEntry } from "@t3tools/contracts/presence";

export interface TeammateWhereabouts {
  readonly subject: string;
  readonly displayName: string;
  /** The thread their most recently active tab shows, or null when no tab shows one. */
  readonly threadId: ThreadId | null;
  readonly typing: boolean;
}

interface OnlineMember {
  readonly subject: string;
  readonly displayName: string;
  readonly connected: boolean;
}

/**
 * Everyone online but you: connected team members, plus anyone a presence heartbeat
 * reports. Someone with several tabs is where their latest heartbeat says.
 */
export function teammateWhereabouts(input: {
  readonly members: ReadonlyArray<OnlineMember>;
  readonly entries: ReadonlyArray<PresenceEntry>;
  readonly currentSubject: string | null;
}): ReadonlyArray<TeammateWhereabouts> {
  const latestBySubject = new Map<string, PresenceEntry>();
  for (const entry of input.entries) {
    const previous = latestBySubject.get(entry.user.subject);
    if (previous === undefined || entry.lastSeenAt > previous.lastSeenAt) {
      latestBySubject.set(entry.user.subject, entry);
    }
  }
  const people = new Map<string, TeammateWhereabouts>();
  for (const member of input.members) {
    if (!member.connected) continue;
    people.set(member.subject, {
      subject: member.subject,
      displayName: member.displayName,
      threadId: null,
      typing: false,
    });
  }
  for (const entry of latestBySubject.values()) {
    people.set(entry.user.subject, {
      subject: entry.user.subject,
      displayName: people.get(entry.user.subject)?.displayName ?? entry.user.displayName,
      threadId: entry.threadId,
      typing: entry.typing,
    });
  }
  if (input.currentSubject !== null) people.delete(input.currentSubject);
  return [...people.values()].toSorted(
    (left, right) =>
      Number(right.threadId !== null) - Number(left.threadId !== null) ||
      left.displayName.localeCompare(right.displayName) ||
      left.subject.localeCompare(right.subject),
  );
}

/**
 * Selects the people other than you in one thread. It returns the previous array while
 * nobody arrives, leaves or starts typing there, so a row re-renders only on those.
 */
export function makeThreadViewersSelector(threadId: ThreadId, currentSubject: string | null) {
  let last: { readonly key: string; readonly viewers: ReadonlyArray<PresenceEntry> } | null = null;
  return (entries: ReadonlyArray<PresenceEntry>): ReadonlyArray<PresenceEntry> => {
    const bySubject = new Map<string, PresenceEntry>();
    for (const entry of entries) {
      if (entry.threadId !== threadId || entry.user.subject === currentSubject) continue;
      const previous = bySubject.get(entry.user.subject);
      bySubject.set(entry.user.subject, {
        ...entry,
        typing: entry.typing || (previous?.typing ?? false),
      });
    }
    const viewers = [...bySubject.values()].toSorted(
      (left, right) =>
        left.user.displayName.localeCompare(right.user.displayName) ||
        left.user.subject.localeCompare(right.user.subject),
    );
    const key = viewers
      .map(
        (viewer) => `${viewer.user.subject}\u0000${viewer.user.displayName}\u0000${viewer.typing}`,
      )
      .join("\u0001");
    if (last === null || last.key !== key) last = { key, viewers };
    return last.viewers;
  };
}
