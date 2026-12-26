import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  SideThreadId,
  SideThreadMessageId,
  type CollaborationUser,
} from "@t3tools/contracts/collaboration";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { makeThreadFixture } from "../test-fixtures";
import { deriveTeamInboxItems } from "./teamInbox";
import { TeamInboxView } from "./TeamInboxView";

const environmentId = EnvironmentId.make("primary");
const me: CollaborationUser = { subject: "google:me", displayName: "Alex Martin" };
const lea: CollaborationUser = { subject: "google:lea", displayName: "Léa Morel" };
const tom: CollaborationUser = { subject: "google:tom", displayName: "Tom Rivera" };
const ago = (minutes: number) =>
  new Date(Date.UTC(2026, 10, 1, 12, 0) - minutes * 60_000).toISOString();

function conversation(input: {
  readonly title: string;
  readonly author: CollaborationUser;
  readonly text: string;
  readonly minutes: number;
  readonly mention?: boolean;
  readonly read?: boolean;
}) {
  const createdAt = ago(input.minutes);
  const message = {
    id: SideThreadMessageId.make(`message-${input.title}`),
    author: input.author,
    text: input.text,
    mentions: input.mention ? [me] : [],
    hasAttachments: false,
    createdAt,
  };
  return {
    ...makeThreadFixture(),
    environmentId,
    id: ThreadId.make(input.title),
    title: input.title,
    archivedAt: null,
    teamDiscussion: {
      id: SideThreadId.make(`thread:${input.title}`),
      createdBy: input.author,
      updatedAt: createdAt,
      archivedAt: null,
      messageCount: 1,
      latestMessage: message,
      latestMentions: input.mention ? [message] : [],
      participants: [me, lea, tom],
      readBy: input.read ? [{ user: me, lastReadAt: ago(0) }] : [],
    },
  };
}

const items = deriveTeamInboxItems({
  threads: [
    conversation({
      title: "Fix reconnect loop after the laptop wakes up",
      author: lea,
      text: "@alex.martin can you check the retry delay before I merge? It doubles on every attempt, so a long sleep leaves people waiting for minutes.",
      minutes: 4,
      mention: true,
    }),
    conversation({
      title: "Quota bars in the model picker",
      author: tom,
      text: "The numbers match on my side now.",
      minutes: 22,
    }),
    conversation({
      title: "Dark mode contrast pass",
      author: lea,
      text: "@alex.martin looks good,\nshipping it.",
      minutes: 190,
      mention: true,
      read: true,
    }),
    conversation({
      title: "Upload progress on mobile",
      author: me,
      text: "I'll take the Android half.",
      minutes: 1500,
    }),
  ],
  environmentId,
  currentSubject: me.subject,
});

async function setup(list = items) {
  const onOpen = vi.fn();
  const onMarkRead = vi.fn(async () => {});
  const screen = await render(
    <SidebarProvider>
      <div className="flex h-dvh w-full min-w-0">
        <TeamInboxView
          items={list}
          onOpen={onOpen}
          onMarkRead={onMarkRead}
          onEnableNotifications={null}
        />
      </div>
    </SidebarProvider>,
  );
  return { screen, onOpen, onMarkRead };
}

describe("TeamInboxView", () => {
  it("puts new messages ahead of the ones already read", async () => {
    const { screen } = await setup();
    await using _ = screen;
    const unread = screen.getByRole("region", { name: "New" });
    const read = screen.getByRole("region", { name: "Earlier" });
    await expect.element(unread.getByRole("listitem")).toHaveLength(2);
    await expect
      .element(unread.getByRole("button", { name: /Léa Morel mentioned you in Fix reconnect/ }))
      .toBeVisible();
    await expect
      .element(read.getByRole("button", { name: "You in Upload progress on mobile" }))
      .toBeVisible();
  });

  it("narrows the list to unread messages or mentions", async () => {
    const { screen } = await setup();
    await using _ = screen;
    await userEvent.click(screen.getByRole("button", { name: /^Unread/ }).first());
    await expect.element(screen.getByRole("region", { name: "Earlier" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mentions", exact: true }));
    await expect.element(screen.getByRole("listitem")).toHaveLength(2);
    await expect.element(screen.getByText("Quota bars")).not.toBeInTheDocument();
  });

  it("marks one conversation read without opening it", async () => {
    const { screen, onOpen, onMarkRead } = await setup();
    await using _ = screen;
    await userEvent.click(
      screen.getByRole("button", { name: "Mark Quota bars in the model picker as read" }),
    );
    expect(onMarkRead).toHaveBeenCalledExactlyOnceWith([items[1]]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("opens the conversation from anywhere on its row", async () => {
    const { screen, onOpen } = await setup();
    await using _ = screen;
    await userEvent.click(screen.getByText("The numbers match on my side now."), { force: true });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(items[1]);
  });

  it("marks only unread conversations from Mark all read", async () => {
    const { screen, onMarkRead } = await setup();
    await using _ = screen;
    await userEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(onMarkRead).toHaveBeenCalledExactlyOnceWith([items[0], items[1]]);
  });

  it("keeps long titles inside a phone-width page", async () => {
    await page.viewport(375, 700);
    const { screen } = await setup();
    await using _ = screen;
    await expect.element(screen.getByRole("region", { name: "New" })).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
    const row = screen.getByRole("listitem").first().element().getBoundingClientRect();
    expect(row.right).toBeLessThanOrEqual(375);
  });
});
