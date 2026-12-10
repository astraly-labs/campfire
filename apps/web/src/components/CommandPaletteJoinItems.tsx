import { useGT } from "gt-react";
import { UsersIcon } from "lucide-react";

import { CollaborationAvatar } from "../collaboration/CollaborationAvatar";
import { useJoinThread, useTeammatesOnline } from "../collaboration/TeammatesOnline";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";

/** "Join a teammate": opens the thread a teammate is in. Absent while nobody is in one. */
export function useCommandPaletteJoinItem(): CommandPaletteSubmenuItem | null {
  const gt = useGT();
  const join = useJoinThread();
  const joinable = useTeammatesOnline().flatMap((teammate) =>
    teammate.thread === null ? [] : [{ ...teammate, thread: teammate.thread }],
  );
  if (joinable.length === 0) return null;
  const title = gt`Join a teammate`;
  return {
    kind: "submenu",
    value: "action:join-teammate",
    searchTerms: [
      "join",
      "teammate",
      "follow",
      "presence",
      ...joinable.map((teammate) => teammate.displayName),
    ],
    title,
    icon: <UsersIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <UsersIcon className={ADDON_ICON_CLASS} />,
    groups: [
      {
        value: "teammates",
        label: title,
        items: joinable.map((teammate) => ({
          kind: "action",
          value: `join-teammate:${teammate.subject}`,
          title: teammate.displayName,
          description: teammate.typing
            ? gt`Typing in ${{ title: teammate.thread.title }}`
            : teammate.thread.title,
          searchTerms: [teammate.displayName, teammate.thread.title],
          icon: (
            <CollaborationAvatar
              user={teammate}
              size="xs"
              labelPrefix={gt({ context: "avatar tooltip prefix before a name" })`Online:`}
            />
          ),
          run: async () => {
            await join(teammate.thread);
          },
        })),
      },
    ],
  };
}
