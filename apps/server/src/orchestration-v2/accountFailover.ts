import { CommandId, MessageId, type RunId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2Command,
  type OrchestrationV2ProviderFailureClass,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  WORKSPACE_MISSING_ERROR_CODE,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import {
  latestExecutedRun,
  latestRootProviderFailure,
} from "@t3tools/shared/orchestrationV2ThreadError";
import { accountFailoverSelection } from "@t3tools/shared/usageLimits";

/** Failures another account can get past. Permission and validation errors would only repeat. */
export const ACCOUNT_FAILOVER_CLASSES: ReadonlySet<OrchestrationV2ProviderFailureClass> = new Set([
  "usage_limit",
  "provider_error",
  "transport_error",
]);

/**
 * Continues a thread whose latest run failed on the next account of the same provider kind, with
 * the same model and options, the way a user switches account and presses Resume.
 */
export function accountFailoverCommand(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "runs" | "turnItems" | "runtimeRequests"
  >,
  providers: ReadonlyArray<ServerProvider>,
  settings: ServerSettings,
  now: number,
): Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }> | null {
  const { thread } = projection;
  const run = latestExecutedRun(projection.runs);
  const failure = latestRootProviderFailure(run, projection.turnItems);
  if (
    run === null ||
    failure === null ||
    !ACCOUNT_FAILOVER_CLASSES.has(failure.class) ||
    // Reported as a provider error, but every account would miss the same folder.
    failure.code === WORKSPACE_MISSING_ERROR_CODE ||
    thread.archivedAt !== null ||
    thread.deletedAt !== null ||
    thread.settledOverride === "settled" ||
    // The user already moved the thread elsewhere; their choice wins.
    thread.providerInstanceId !== run.providerInstanceId ||
    projection.runtimeRequests.some((request) => request.status === "pending")
  )
    return null;
  const selection = accountFailoverSelection({
    failed: run.modelSelection,
    tried: accountsTried(run, projection.runs),
    providers,
    now,
    settings,
    projectId: thread.projectId,
  });
  if (selection === null) return null;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`account-failover:${run.id}`),
    messageId: MessageId.make(`account-failover:${run.id}`),
    threadId: thread.id,
    manualContinuationOfRunId: run.id,
    modelSelection: selection,
    text: "Continue where you left off.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}

/** Each continuation names the failed run it picked up, so the chain back lists every account used. */
function accountsTried(
  failed: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
): ReadonlySet<ProviderInstanceId> {
  const byId = new Map<RunId, OrchestrationV2Run>(runs.map((run) => [run.id, run]));
  const tried = new Set<ProviderInstanceId>();
  const seen = new Set<RunId>();
  let current: OrchestrationV2Run | undefined = failed;
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    tried.add(current.providerInstanceId);
    const previous: OrchestrationV2Run | undefined =
      current.manualContinuationOfRunId === undefined
        ? undefined
        : byId.get(current.manualContinuationOfRunId);
    current = previous?.status === "failed" ? previous : undefined;
  }
  return tried;
}
