import { makeThreadFixture } from "../test-fixtures";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { SideThreadId, SideThreadMessageId } from "@t3tools/contracts/collaboration";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { countUnreadTeamInboxItems, deriveTeamInboxItems, teamInboxSections } from "./teamInbox";

const environmentId = EnvironmentId.make("primary");
const alice = { subject: "google:alice", displayName: "Alice" } as const;
const bob = { subject: "google:bob", displayName: "Bob" } as const;

function thread(input: {
  readonly id: string;
  readonly author?: typeof alice | typeof bob;
  readonly mentions?: ReadonlyArray<typeof alice | typeof bob>;
  readonly participants?: ReadonlyArray<typeof alice | typeof bob>;
  readonly lastReadAt?: string;
}): EnvironmentThreadShell {
  const createdAt = "2026-07-23T00:00:00.000Z";
  const message = {
    id: SideThreadMessageId.make(`message-${input.id}`),
    author: input.author ?? bob,
    text: `Update for ${input.id}`,
    mentions: [...(input.mentions ?? [])],
    hasAttachments: false,
    createdAt,
  } as const;
  return {
    ...makeThreadFixture(),
    environmentId,
    id: ThreadId.make(input.id),
    projectId: ProjectId.make("project"),
    title: input.id,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt,
    updatedAt: createdAt,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    teamDiscussion: {
      id: SideThreadId.make(`thread:${input.id}`),
      createdBy: bob,
      updatedAt: createdAt,
      archivedAt: null,
      messageCount: 1,
      latestMessage: message,
      latestMentions: input.mentions?.length ? [message] : [],
      participants: [...(input.participants ?? [])],
      readBy: input.lastReadAt ? [{ user: alice, lastReadAt: input.lastReadAt }] : [],
    },
  };
}

describe("deriveTeamInboxItems", () => {
  it("surfaces unread Google mentions and collaborative activity", () => {
    const items = deriveTeamInboxItems({
      threads: [
        thread({ id: "mention", mentions: [alice], participants: [alice, bob] }),
        thread({ id: "activity", participants: [alice, bob] }),
        thread({ id: "unrelated", participants: [bob] }),
      ],
      environmentId,
      currentSubject: alice.subject,
    });

    expect(items.map((item) => item.thread.id)).toEqual(["activity", "mention"]);
    expect(items.find((item) => item.thread.id === "mention")?.isMention).toBe(true);
    expect(countUnreadTeamInboxItems(items)).toBe(2);
  });

  it("keeps read conversations visible without counting them as unread", () => {
    const items = deriveTeamInboxItems({
      threads: [
        thread({
          id: "read",
          mentions: [alice],
          participants: [alice, bob],
          lastReadAt: "2026-07-23T00:01:00.000Z",
        }),
      ],
      environmentId,
      currentSubject: alice.subject,
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.unread).toBe(false);
    expect(items[0]?.isMention).toBe(false);
  });
});

describe("teamInboxSections", () => {
  const read = "2026-07-23T00:01:00.000Z";
  const items = deriveTeamInboxItems({
    threads: [
      thread({ id: "new-activity", participants: [alice, bob] }),
      thread({ id: "new-mention", mentions: [alice], participants: [alice, bob] }),
      thread({ id: "read-activity", participants: [alice, bob], lastReadAt: read }),
      thread({
        id: "read-mention",
        mentions: [alice],
        participants: [alice, bob],
        lastReadAt: read,
      }),
      thread({ id: "mine", author: alice, participants: [alice, bob] }),
      thread({ id: "self-mention", author: alice, mentions: [alice], participants: [alice] }),
    ],
    environmentId,
    currentSubject: alice.subject,
  });
  const ids = (filter: Parameters<typeof teamInboxSections>[1]) => {
    const sections = teamInboxSections(items, filter);
    return {
      unread: sections.unread.map((item) => item.thread.id),
      read: sections.read.map((item) => item.thread.id),
    };
  };

  it("splits new conversations from the ones already read", () => {
    expect(ids("all")).toEqual({
      unread: ["new-activity", "new-mention"],
      read: ["mine", "read-activity", "read-mention", "self-mention"],
    });
    expect(ids("unread")).toEqual({ unread: ["new-activity", "new-mention"], read: [] });
  });

  it("lists mentions from others, read ones included", () => {
    expect(ids("mentions")).toEqual({ unread: ["new-mention"], read: ["read-mention"] });
  });

  it("keeps a read mention read when someone else replies after it", () => {
    const base = thread({
      id: "replied",
      mentions: [alice],
      participants: [alice, bob],
      lastReadAt: read,
    });
    const discussion = base.teamDiscussion!;
    const replied = deriveTeamInboxItems({
      threads: [
        {
          ...base,
          teamDiscussion: {
            ...discussion,
            latestMessage: {
              ...discussion.latestMessage!,
              id: SideThreadMessageId.make("reply"),
              author: bob,
              mentions: [],
              createdAt: "2026-07-23T00:02:00.000Z",
            },
          },
        },
      ],
      environmentId,
      currentSubject: alice.subject,
    });
    expect(teamInboxSections(replied, "all").unread).toHaveLength(1);
    expect(teamInboxSections(replied, "mentions")).toMatchObject({
      unread: [],
      read: [{ isMention: true }],
    });
  });

  it("shows the mention itself when the conversation moved on", () => {
    const base = thread({
      id: "moved-on",
      mentions: [alice],
      participants: [alice, bob],
      lastReadAt: read,
    });
    const discussion = base.teamDiscussion!;
    const [item] = deriveTeamInboxItems({
      threads: [
        {
          ...base,
          teamDiscussion: {
            ...discussion,
            latestMessage: {
              ...discussion.latestMessage!,
              id: SideThreadMessageId.make("reply"),
              author: alice,
              text: "On it",
              mentions: [],
              createdAt: "2026-07-23T00:02:00.000Z",
            },
          },
        },
      ],
      environmentId,
      currentSubject: alice.subject,
    });
    expect(item).toMatchObject({ fromMe: true, preview: { text: "On it" } });
    expect(teamInboxSections([item!], "mentions").read[0]).toMatchObject({
      fromMe: false,
      isMention: true,
      preview: { text: "Update for moved-on" },
    });
  });
});
