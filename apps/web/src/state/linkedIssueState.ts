import { selectEnvironmentQueryData } from "@t3tools/client-runtime/state/runtime";
import type { IssueState } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

const READ_BATCH = 4;

/**
 * The one state a badge shows for several linked issues: the first open one, else how they closed,
 * or null while that is unknown. `read` starts a request, so issues are read a few at a time and
 * none after an open one, which already decides the badge.
 */
export function linkedIssuesState<Link>(
  links: ReadonlyArray<Link>,
  read: (link: Link) => AsyncResult.AsyncResult<{ readonly state: IssueState } | null, unknown>,
): IssueState | null {
  const states: Array<IssueState | undefined> = [];
  for (let start = 0; start < links.length; start += READ_BATCH) {
    const results = links.slice(start, start + READ_BATCH).map(read);
    const batch = results.map((result) => selectEnvironmentQueryData(result)?.state);
    const open = batch.find((state) => state?.category === "open");
    if (open !== undefined) return open;
    // A failed read is settled: a later issue can still be open.
    if (results.some((result, index) => batch[index] === undefined && isLoading(result))) {
      return null;
    }
    states.push(...batch);
  }
  if (states.includes(undefined)) return null;
  return (
    states.find((state) => state?.closeReason && state.closeReason !== "completed") ??
    states[0] ??
    null
  );
}

const isLoading = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  AsyncResult.isInitial(result) || result.waiting;
