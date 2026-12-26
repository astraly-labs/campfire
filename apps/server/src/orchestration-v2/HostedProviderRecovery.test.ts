// oxlint-disable t3code/no-mock-soup-in-tests -- fork test written before upstream banned Layer.mock; port to Story.
import { assert, it } from "@effect/vitest";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as HostedProviderRecovery from "./HostedProviderRecovery.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as RunExecutionService from "./RunExecutionService.ts";

const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const now = DateTime.makeUnsafe("2026-11-18T00:00:00.000Z");

const hostedSession = (
  id: string,
  stop: Effect.Effect<void>,
): Adapter.ProviderAdapterHostedSession => ({
  input: {
    threadId: ThreadId.make(`thread-${id}`),
    providerSessionId: ProviderSessionId.make(id),
    modelSelection: { instanceId, model: "gpt-5.4" },
    runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: "/workspace" },
  },
  mcpSessions: [],
  session: {
    id: ProviderSessionId.make(id),
    driver,
    providerInstanceId: instanceId,
    status: "running",
    cwd: "/workspace",
    model: "gpt-5.4",
    capabilities: CodexProviderCapabilities,
    createdAt: now,
    updatedAt: now,
    lastError: null,
  },
  turns: [],
  stop,
});

it.effect("stops a hosted session it cannot reattach instead of failing startup", () =>
  Effect.gen(function* () {
    const stopped = yield* Ref.make<ReadonlyArray<string>>([]);
    const released = yield* Ref.make<ReadonlyArray<string>>([]);
    const adapter = yield* Adapter.ProviderAdapter.pipe(
      Effect.provide(
        Layer.mock(Adapter.ProviderAdapter)({
          instanceId,
          driver,
          hostedSessions: Effect.succeed([
            hostedSession(
              "deleted-thread",
              Ref.update(stopped, (ids) => [...ids, "deleted-thread"]),
            ),
          ]),
        }),
      ),
    );
    const recovery = yield* HostedProviderRecovery.HostedProviderRecovery.pipe(
      Effect.provide(
        HostedProviderRecovery.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
                list: () => Effect.succeed([instanceId]),
                get: () => Effect.succeed(adapter),
              }),
              Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
                release: (input) =>
                  Ref.update(released, (ids) => [...ids, input.providerSessionId]),
              }),
              Layer.mock(ProjectionStore.ProjectionStoreV2)({
                getThreadProjection: (threadId) =>
                  Effect.fail(new ProjectionStore.ProjectionStoreThreadNotFoundError({ threadId })),
              }),
              Layer.mock(RunExecutionService.RunExecutionServiceV2)({}),
              Layer.mock(McpSessionRegistry.McpSessionRegistry)({}),
              Layer.mock(McpProviderSessions.McpProviderSessions)({}),
            ),
          ),
        ),
      ),
    );

    const preserved = yield* recovery.preserve(true);

    assert.deepStrictEqual([...preserved.sessionIds], []);
    assert.deepStrictEqual([...preserved.threadIds], []);
    assert.deepStrictEqual(yield* Ref.get(released), ["deleted-thread"]);
    assert.deepStrictEqual(yield* Ref.get(stopped), ["deleted-thread"]);
  }),
);
