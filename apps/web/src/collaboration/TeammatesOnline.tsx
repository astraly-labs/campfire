import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { PresenceEntry, PresenceSnapshot } from "@t3tools/contracts/presence";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { useLocalStorage } from "../hooks/useLocalStorage";
import { cn } from "../lib/utils";
import { PresenceAvatarStack } from "../presence/PresenceAvatarStack";
import { makeThreadViewersSelector, teammateWhereabouts } from "../presence/teammates";
import { authEnvironment } from "../state/auth";
import { useQuietThreadShells } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { presenceEnvironment } from "../state/presence";
import { useEnvironmentQuery, useEnvironmentQuerySelector } from "../state/query";
import { buildThreadRouteParams } from "../threadRoutes";
import { CollaborationAvatar } from "./CollaborationAvatar";
import { selectCurrentSubject, useGoogleTeam } from "./googleTeam";

const NO_ENTRIES: ReadonlyArray<PresenceEntry> = [];
const ONLINE_NOW_COLLAPSED_KEY = "t3code:sidebar:online-now-collapsed";

/** Teammates online on the team server, each with the thread they are in when you can open it. */
export function useTeammatesOnline() {
  const environmentId = usePrimaryEnvironmentId();
  const team = useGoogleTeam(environmentId);
  const presence = useEnvironmentQuery(
    environmentId === null ? null : presenceEnvironment.snapshot({ environmentId, input: {} }),
  );
  const currentSubject = useEnvironmentQuerySelector(
    environmentId === null ? null : authEnvironment.accessChanges({ environmentId, input: null }),
    selectCurrentSubject,
  );
  const shells = useQuietThreadShells();
  return teammateWhereabouts({
    members: team.members,
    entries: presence.data?.entries ?? NO_ENTRIES,
    currentSubject,
  }).map((teammate) => ({
    ...teammate,
    thread:
      teammate.threadId === null
        ? null
        : (shells.find(
            (shell) => shell.environmentId === environmentId && shell.id === teammate.threadId,
          ) ?? null),
  }));
}

export function useJoinThread() {
  const navigate = useNavigate();
  return (thread: EnvironmentThreadShell) =>
    navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
}

export function TeammatesOnline() {
  const gt = useGT();
  const teammates = useTeammatesOnline();
  const join = useJoinThread();
  const [collapsed, setCollapsed] = useLocalStorage(
    ONLINE_NOW_COLLAPSED_KEY,
    false,
    Schema.Boolean,
  );
  if (teammates.length === 0) return null;
  return (
    <section className="px-3 pt-2 pb-2" aria-label={gt`Teammates online`}>
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(!collapsed)}
        className="flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-2xs text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground"
      >
        <ChevronDownIcon className={cn("size-3 shrink-0", collapsed && "-rotate-90")} />
        <span>{gt({ context: "sidebar heading, teammates connected right now" })`Online now`}</span>
        <span className="tabular-nums">{teammates.length}</span>
      </button>
      {collapsed ? null : (
        <ul className="mt-1 flex flex-col gap-0.5">
          {teammates.map((teammate) => {
            const { thread } = teammate;
            const where =
              thread === null
                ? gt({ context: "teammate is online but not in a thread you can open" })`Elsewhere`
                : teammate.typing
                  ? gt`Typing in ${{ title: thread.title }}`
                  : thread.title;
            const content = (
              <>
                <CollaborationAvatar
                  user={teammate}
                  size="xs"
                  labelPrefix={gt({ context: "avatar tooltip prefix before a name" })`Online:`}
                />
                <span className="shrink-0 text-foreground">{teammate.displayName}</span>
                <span className="min-w-0 truncate text-muted-foreground">{where}</span>
              </>
            );
            return (
              <li key={teammate.subject}>
                {thread === null ? (
                  <div className="flex items-center gap-2.5 px-1.5 py-1.5 text-xs">{content}</div>
                ) : (
                  <button
                    type="button"
                    className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left text-xs hover:bg-sidebar-row-hover"
                    aria-label={gt`Join ${{ name: teammate.displayName }} in ${{ title: thread.title }}`}
                    onClick={() => void join(thread)}
                  >
                    {content}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** The other people looking at a thread, for its sidebar row. */
export function ThreadViewers({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const environmentId = thread.environmentId;
  const currentSubject = useEnvironmentQuerySelector(
    authEnvironment.accessChanges({ environmentId, input: null }),
    selectCurrentSubject,
  );
  // The compiler keeps one selector per thread and viewer; it holds its last array, so the
  // row skips presence changes elsewhere.
  const pick = makeThreadViewersSelector(thread.id, currentSubject);
  const select = (result: AsyncResult.AsyncResult<PresenceSnapshot, unknown>) =>
    pick(AsyncResult.getOrElse(result, () => null)?.entries ?? NO_ENTRIES);
  const viewers = useEnvironmentQuerySelector(
    presenceEnvironment.snapshot({ environmentId, input: {} }),
    select,
  );
  return <PresenceAvatarStack viewers={viewers} />;
}
