import { RunId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2ProviderFailureClass,
  type OrchestrationV2Run,
  WORKSPACE_MISSING_ERROR_CODE,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { accountFailoverCommand } from "./accountFailover.ts";

const now = Date.parse("2026-12-18T12:00:00.000Z");
const claude = ProviderDriverKind.make("claudeAgent");
const model = "claude-opus-5-5";
const accounts = ["claude_1", "claude_2", "claude_3"];

const providers = accounts.map((id): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: claude,
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-18T11:00:00.000Z",
  models: [{ slug: model, name: "Opus", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
}));
const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  providerInstances: Object.fromEntries(accounts.map((id) => [id, { driver: claude, config: {} }])),
};

/** One failed run per account, each continuing the one before it. */
function failedChain(
  chain: ReadonlyArray<string>,
  failureClass: OrchestrationV2ProviderFailureClass,
  code: string | null = null,
) {
  const runs = chain.map((account, index) => {
    const at = DateTime.makeUnsafe(now - (chain.length - index) * 60_000);
    return {
      id: RunId.make(`run:${index}`),
      ordinal: index + 1,
      status: "failed",
      rootNodeId: `node:${index}`,
      providerInstanceId: ProviderInstanceId.make(account),
      modelSelection: {
        instanceId: ProviderInstanceId.make(account),
        model,
        options: [{ id: "effort", value: "max" }],
      },
      ...(index === 0 ? {} : { manualContinuationOfRunId: RunId.make(`run:${index - 1}`) }),
      createdAt: at,
      startedAt: at,
      completedAt: at,
    } as unknown as OrchestrationV2Run;
  });
  const last = runs.at(-1)!;
  return {
    thread: {
      id: "thread:1",
      projectId: null,
      providerInstanceId: last.providerInstanceId,
      archivedAt: null,
      deletedAt: null,
      settledOverride: null,
    },
    runs,
    turnItems: runs.map((run) => ({
      type: "error",
      status: "failed",
      id: `error:${run.id}`,
      runId: run.id,
      nodeId: run.rootNodeId,
      ordinal: 1,
      updatedAt: run.completedAt,
      failure: { class: failureClass, message: "stopped", code, retryable: false },
    })),
    runtimeRequests: [],
  } as never as Parameters<typeof accountFailoverCommand>[0];
}

const nextAccount = (projection: Parameters<typeof accountFailoverCommand>[0]) =>
  accountFailoverCommand(projection, providers, settings, now)?.modelSelection?.instanceId ?? null;

describe("account failover command", () => {
  it("continues the failed run on the next account with the same model and options", () => {
    const command = accountFailoverCommand(
      failedChain(["claude_1"], "usage_limit"),
      providers,
      settings,
      now,
    );
    expect(command).toMatchObject({
      type: "message.dispatch",
      commandId: "account-failover:run:0",
      manualContinuationOfRunId: "run:0",
      modelSelection: { instanceId: "claude_2", model, options: [{ id: "effort", value: "max" }] },
    });
  });

  it.each([
    ["a provider error", ["claude_1"], "provider_error", "claude_2"],
    ["a transport error", ["claude_1"], "transport_error", "claude_2"],
    [
      "the account after every one tried in the chain",
      ["claude_1", "claude_2"],
      "usage_limit",
      "claude_3",
    ],
    [
      "nothing once every account failed",
      ["claude_1", "claude_2", "claude_3"],
      "provider_error",
      null,
    ],
    ["nothing for a permission error", ["claude_1"], "permission_error", null],
    ["nothing for a validation error", ["claude_1"], "validation_error", null],
  ] as const)("picks %s", (_name, chain, failureClass, expected) => {
    expect(nextAccount(failedChain(chain, failureClass))).toBe(expected);
  });

  it("does nothing when the thread's folder is missing", () => {
    expect(
      nextAccount(failedChain(["claude_1"], "provider_error", WORKSPACE_MISSING_ERROR_CODE)),
    ).toBeNull();
  });

  it.each([
    ["the user switched the thread elsewhere", { thread: { providerInstanceId: "claude_3" } }],
    ["the thread is archived", { thread: { archivedAt: "2026-12-18T11:00:00.000Z" } }],
    ["the thread is settled", { thread: { settledOverride: "settled" } }],
    [
      "a runtime request waits on the user",
      { thread: {}, runtimeRequests: [{ status: "pending" }] },
    ],
  ])("does nothing when %s", (_name, overrides: { readonly thread: object }) => {
    const projection = failedChain(["claude_1"], "usage_limit");
    expect(
      nextAccount({
        ...projection,
        ...overrides,
        thread: { ...projection.thread, ...overrides.thread },
      } as never),
    ).toBeNull();
  });
});
