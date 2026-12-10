import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { PresenceEntry, PresenceSnapshot } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";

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
  if (teammates.length === 0) return null;
  return (
    <section className="px-3 pt-1" aria-label={gt`Teammates online`}>
      <p className="px-1 text-3xs text-muted-foreground">
        {gt({ context: "sidebar heading, teammates connected right now" })`Online now`}
      </p>
      <ul className="flex flex-col">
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
                <div className="flex items-center gap-2 px-1 py-1 text-xs">{content}</div>
              ) : (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-xs hover:bg-sidebar-row-selected"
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
