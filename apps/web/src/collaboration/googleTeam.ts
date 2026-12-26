import type { AuthAccessStreamEvent, AuthClientSession } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SideThreadAuthor } from "@t3tools/contracts/collaboration";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { authEnvironment } from "../state/auth";
import { useEnvironmentQuery } from "../state/query";

export interface GoogleTeamMember extends SideThreadAuthor {
  readonly current: boolean;
  readonly connected: boolean;
}

export function googleTeamMembersFromSessions(
  sessions: ReadonlyArray<AuthClientSession>,
): ReadonlyArray<GoogleTeamMember> {
  const bySubject = new Map<string, GoogleTeamMember>();
  for (const session of sessions) {
    if (!session.subject.startsWith("google:")) continue;
    // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- AuthClientSession.client is display metadata, not an RPC client.
    const displayName = session.client.label?.trim() || session.subject;
    const previous = bySubject.get(session.subject);
    bySubject.set(session.subject, {
      subject: session.subject,
      displayName:
        previous && previous.displayName !== previous.subject ? previous.displayName : displayName,
      current: (previous?.current ?? false) || session.current,
      connected: (previous?.connected ?? false) || session.connected,
    });
  }
  return [...bySubject.values()].toSorted(
    (left, right) =>
      Number(right.connected) - Number(left.connected) ||
      left.displayName.localeCompare(right.displayName) ||
      left.subject.localeCompare(right.subject),
  );
}

/** The subject this client is signed in as, Google or not, read from the folded access stream. */
export function selectCurrentSubject(
  result: AsyncResult.AsyncResult<AuthAccessStreamEvent, unknown>,
): string | null {
  const event = AsyncResult.getOrElse(result, () => null);
  if (event?.type !== "snapshot") return null;
  return event.payload.clientSessions.find((session) => session.current)?.subject ?? null;
}

export function useGoogleTeam(environmentId: EnvironmentId | null) {
  const access = useEnvironmentQuery(
    environmentId === null ? null : authEnvironment.accessChanges({ environmentId, input: null }),
  );
  const event = access.data;
  const members =
    event?.type === "snapshot" ? googleTeamMembersFromSessions(event.payload.clientSessions) : [];
  const current = members.find((member) => member.current) ?? null;
  return { members, current, error: access.error, isPending: access.isPending };
}
