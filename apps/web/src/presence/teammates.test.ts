import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PresenceEntry } from "@t3tools/contracts/presence";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadViewersSelector, teammateWhereabouts } from "./teammates";

const threadA = ThreadId.make("thread-a");
const threadB = ThreadId.make("thread-b");

function entry(input: {
  readonly session: string;
  readonly subject: string;
  readonly name: string;
  readonly threadId: ThreadId | null;
  readonly typing?: boolean;
  readonly seenAt?: string;
}): PresenceEntry {
  return {
    sessionId: input.session as never,
    user: { subject: input.subject, displayName: input.name },
    threadId: input.threadId,
    typing: input.typing ?? false,
    lastSeenAt: input.seenAt ?? "2026-12-10T10:00:00.000Z",
  };
}

describe("teammateWhereabouts", () => {
  it("lists connected teammates but not you, people in a thread first", () => {
    const result = teammateWhereabouts({
      members: [
        { subject: "google:me", displayName: "Me", connected: true },
        { subject: "google:alice", displayName: "Alice", connected: true },
        { subject: "google:zoe", displayName: "Zoe", connected: true },
        { subject: "google:gone", displayName: "Gone", connected: false },
      ],
      entries: [
        entry({ session: "s-me", subject: "google:me", name: "Me", threadId: threadA }),
        entry({ session: "s-zoe", subject: "google:zoe", name: "Zoe", threadId: threadB }),
      ],
      currentSubject: "google:me",
    });

    expect(result).toEqual([
      { subject: "google:zoe", displayName: "Zoe", threadId: threadB, typing: false },
      { subject: "google:alice", displayName: "Alice", threadId: null, typing: false },
    ]);
  });

  it("places someone with several tabs where their latest heartbeat says", () => {
    const result = teammateWhereabouts({
      members: [],
      entries: [
        entry({
          session: "s-1",
          subject: "google:bob",
          name: "Bob",
          threadId: threadA,
          seenAt: "2026-12-10T10:00:05.000Z",
        }),
        entry({
          session: "s-2",
          subject: "google:bob",
          name: "Bob",
          threadId: threadB,
          typing: true,
          seenAt: "2026-12-10T10:00:01.000Z",
        }),
      ],
      currentSubject: null,
    });

    expect(result).toEqual([
      { subject: "google:bob", displayName: "Bob", threadId: threadA, typing: false },
    ]);
  });

  it("keeps the team's display name over the session's", () => {
    const result = teammateWhereabouts({
      members: [{ subject: "google:alice", displayName: "Alice Martin", connected: true }],
      entries: [
        entry({ session: "s-a", subject: "google:alice", name: "alice", threadId: threadA }),
      ],
      currentSubject: null,
    });

    expect(result.map((teammate) => teammate.displayName)).toEqual(["Alice Martin"]);
  });
});

describe("makeThreadViewersSelector", () => {
  it("selects the other people in the thread, one per person", () => {
    const select = makeThreadViewersSelector(threadA, "google:me");
    const viewers = select([
      entry({ session: "s-me", subject: "google:me", name: "Me", threadId: threadA }),
      entry({ session: "s-b1", subject: "google:bob", name: "Bob", threadId: threadA }),
      entry({
        session: "s-b2",
        subject: "google:bob",
        name: "Bob",
        threadId: threadA,
        typing: true,
      }),
      entry({ session: "s-a", subject: "google:alice", name: "Alice", threadId: threadA }),
      entry({ session: "s-z", subject: "google:zoe", name: "Zoe", threadId: threadB }),
    ]);

    expect(viewers.map((viewer) => [viewer.user.displayName, viewer.typing])).toEqual([
      ["Alice", false],
      ["Bob", true],
    ]);
  });

  it("returns the same array until someone in the thread changes", () => {
    const select = makeThreadViewersSelector(threadA, null);
    const alice = entry({
      session: "s-a",
      subject: "google:alice",
      name: "Alice",
      threadId: threadA,
    });
    const first = select([alice]);
    const elsewhere = select([
      alice,
      entry({ session: "s-z", subject: "google:zoe", name: "Zoe", threadId: threadB }),
    ]);
    const typing = select([{ ...alice, typing: true }]);

    expect(elsewhere).toBe(first);
    expect(typing).not.toBe(first);
    expect(typing[0]?.typing).toBe(true);
  });
});
