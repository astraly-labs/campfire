import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as KeyedLock from "@t3tools/shared/KeyedLock";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { accountFailoverCommand } from "./accountFailover.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

// A run's failure lands as a failed run and an error item, in either order, so both are checked.
const mayHaveFailedARun = (event: OrchestrationV2DomainEvent) =>
  (event.type === "run.updated" && event.payload.status === "failed") ||
  (event.type === "turn-item.updated" && event.payload.type === "error");

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const settings = yield* ServerSettings.ServerSettingsService;
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
    const reactions = yield* KeyedLock.makeRunner<ThreadId>();

    const react = Effect.fn("AccountFailoverReactor.react")(function* (threadId: ThreadId) {
      const preferences = yield* settings.getSettings;
      if (!preferences.failoverToOtherAccounts) return;
      const command = accountFailoverCommand(
        yield* projections.getThreadProjection(threadId),
        yield* providerRegistry.getProviders,
        preferences,
        DateTime.toEpochMillis(yield* DateTime.now),
      );
      if (command === null) return;
      yield* Effect.logInfo("[🔁 Account failover] continuing on another account", {
        threadId,
        runId: command.manualContinuationOfRunId,
        instanceId: command.modelSelection?.instanceId,
      });
      yield* threads.dispatch(command);
    });

    yield* forkParked(
      Stream.runForEach(orchestrator.streamReactorEvents("withTurnItems"), (event) =>
        mayHaveFailedARun(event)
          ? reactions.run(
              event.threadId,
              react(event.threadId).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("[🔁 Account failover] could not continue the thread", {
                    threadId: event.threadId,
                    cause,
                  }),
                ),
              ),
            )
          : Effect.void,
      ),
    );
  }),
);
