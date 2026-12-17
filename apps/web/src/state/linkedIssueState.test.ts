import type { IssueState } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { linkedIssuesState } from "./linkedIssueState";

type Result = AsyncResult.AsyncResult<{ readonly state: IssueState }, unknown>;
const open: IssueState = { category: "open", name: "open" };
const completed: IssueState = { category: "closed", name: "closed", closeReason: "completed" };
const notPlanned: IssueState = { category: "closed", name: "closed", closeReason: "not_planned" };
const loaded = (state: IssueState): Result => AsyncResult.success({ state });
const loading: Result = AsyncResult.initial(true);
const failed: Result = AsyncResult.failure(Cause.fail("gone"));

function badge(results: ReadonlyArray<Result>) {
  const reads: number[] = [];
  const state = linkedIssuesState([...results.keys()], (index) => {
    reads.push(index);
    return results[index]!;
  });
  return { state, reads: reads.length };
}

describe("linkedIssuesState", () => {
  it("reads nothing past the batch with an open issue", () => {
    expect(badge([loaded(completed), loaded(open), ...Array(39).fill(loading)])).toEqual({
      state: open,
      reads: 4,
    });
  });

  it("waits for a batch before reading the next", () => {
    expect(badge(Array(41).fill(loading))).toEqual({ state: null, reads: 4 });
    expect(badge([...Array(4).fill(loaded(completed)), ...Array(37).fill(loading)])).toEqual({
      state: null,
      reads: 8,
    });
  });

  it("finds an open issue after one that cannot be read", () => {
    expect(badge([...Array(4).fill(failed), loaded(open)])).toEqual({ state: open, reads: 5 });
  });

  it("keeps showing known states while they are read again", () => {
    const refreshing = AsyncResult.success({ state: completed }, { waiting: true });
    expect(badge(Array(6).fill(refreshing))).toEqual({ state: completed, reads: 6 });
  });

  it("is closed only once every issue is known to be", () => {
    expect(badge([loaded(completed), loaded(notPlanned)]).state).toEqual(notPlanned);
    expect(badge([loaded(completed), failed]).state).toBeNull();
    expect(badge([]).state).toBeNull();
  });
});
