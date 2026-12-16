import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { SidebarInset } from "../components/ui/sidebar";
import type { TeamInboxItem } from "../inbox/teamInbox";
import { TeamInboxView } from "../inbox/TeamInboxView";
import { useTeamInboxItems } from "../inbox/useTeamInboxItems";
import {
  requestTeamNotificationPermission,
  teamNotificationPermission,
} from "../notifications/teamInboxNotifications";
import { useSideThreadUiStore } from "../sidethread/sideThreadUiStore";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";

function TeamInboxRouteView() {
  const navigate = useNavigate();
  const items = useTeamInboxItems();
  const requestOpen = useSideThreadUiStore((state) => state.requestOpen);
  const markRead = useAtomCommand(threadEnvironment.markSideThreadRead, {
    reportDefect: false,
    reportFailure: false,
  });
  const [notificationPermission, setNotificationPermission] = useState(() =>
    teamNotificationPermission(),
  );

  const openItem = (item: TeamInboxItem) => {
    const threadRef = scopeThreadRef(item.thread.environmentId, item.thread.id);
    requestOpen(threadRef);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };

  const markItemsRead = async (unread: ReadonlyArray<TeamInboxItem>) => {
    await Promise.all(
      unread.map((item) =>
        markRead({
          environmentId: item.thread.environmentId,
          input: {
            threadId: item.thread.id,
            sideThreadId: item.discussion.id,
            lastReadAt: item.discussion.latestMessage!.createdAt,
          },
        }),
      ),
    );
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <TeamInboxView
        items={items}
        onOpen={openItem}
        onMarkRead={markItemsRead}
        onEnableNotifications={
          notificationPermission === "default"
            ? () => void requestTeamNotificationPermission().then(setNotificationPermission)
            : null
        }
      />
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/inbox")({
  component: TeamInboxRouteView,
});
