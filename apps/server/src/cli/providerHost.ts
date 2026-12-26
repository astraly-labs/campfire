import * as Command from "effect/cli/Command";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as PortScanner from "../preview/PortScanner.ts";
import { ServerConfig } from "../config.ts";
import { createLocalCodexAdapter } from "../orchestration-v2/Adapters/CodexAdapter.ts";
import { layerAppServerClientFactory } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import {
  startCodexProviderHostServer,
  type HostedCodexAdapter,
} from "../provider/host/CodexProviderHost.ts";
import {
  managedCodexHomePath,
  resolveManagedCodexHomeLayout,
} from "../provider/CodexManagedHome.ts";
import { managedCodexRuntimeProblem } from "../provider/CodexManagedRuntime.ts";
import * as ServerSettings from "../serverSettings.ts";
import { resolveServerConfig, sharedServerCommandFlags } from "./config.ts";

export class CodexProviderHostStartupError extends Schema.TaggedError<CodexProviderHostStartupError>()(
  "CodexProviderHostStartupError",
  { cause: Schema.Defect() },
) {}

const runCodexProviderHost = Effect.fn("runCodexProviderHost")(function* (
  config: ServerConfig["Service"],
  socketPath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const context = yield* Effect.context<
    | Effect.Services<ReturnType<typeof createLocalCodexAdapter>>
    | McpProviderSessions.McpProviderSessions
  >();
  const runPromise = Effect.runPromiseWith(context);
  const mcp = yield* McpProviderSessions.McpProviderSessions;
  const host = yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        startCodexProviderHostServer({
          socketPath,
          createAdapter: async (input, hooks): Promise<HostedCodexAdapter> => {
            const scope = await runPromise(Scope.make());
            const configuration = {
              ...input,
              enabled: input.config.enabled,
              displayName: "Codex",
              accentColor: undefined,
            };
            const continuation = { offer: hooks.continuation, take: Effect.never };
            const make = (
              resolveRuntime?: NonNullable<
                Parameters<typeof createLocalCodexAdapter>[1]
              >["resolveRuntime"],
            ) =>
              createLocalCodexAdapter(configuration, {
                onUsageLimits: hooks.usage,
                remembersToolApprovals: false,
                ...(resolveRuntime === undefined ? {} : { resolveRuntime }),
              }).pipe(
                Effect.provideService(
                  ProviderContinuationRequests.ProviderContinuationRequests,
                  continuation,
                ),
              );
            const adapter = await runPromise(
              make().pipe(Effect.provideService(Scope.Scope, scope)),
            );
            return {
              adapter,
              setMcpSessions: (sessions) =>
                runPromise(
                  Effect.forEach(
                    sessions,
                    ({ capabilities, ...session }) =>
                      mcp.set({
                        ...session,
                        ...(capabilities === undefined
                          ? {}
                          : { capabilities: new Set(capabilities) }),
                      }),
                    { discard: true },
                  ),
                ),
              openSession: Effect.fn("ProviderHost.openSession")(
                function* (input, runtime, _sessionScope) {
                  const local =
                    runtime === undefined ? adapter : yield* make(Effect.succeed(runtime));
                  return yield* local.openSession(input);
                },
                (effect, _input, _runtime, sessionScope) =>
                  effect.pipe(
                    Effect.provideService(Scope.Scope, sessionScope),
                    Effect.provide(context),
                  ),
              ),
              close: () => runPromise(Scope.close(scope, Exit.void)),
            };
          },
          checkRuntime: ({ instanceId, configuration, runtime }) =>
            runPromise(
              resolveManagedCodexHomeLayout(config.stateDir, instanceId, configuration.config).pipe(
                Effect.map((layout) =>
                  managedCodexRuntimeProblem(
                    { instanceId, homePath: managedCodexHomePath(layout) },
                    runtime,
                  ),
                ),
              ),
            ),
          prepareSocket: () =>
            runPromise(
              fs
                .makeDirectory(path.dirname(socketPath), { recursive: true })
                .pipe(Effect.andThen(fs.remove(socketPath, { force: true }))),
            ),
          secureSocket: () => runPromise(fs.chmod(socketPath, 0o600)),
          cleanupSocket: () => runPromise(fs.remove(socketPath, { force: true })),
        }),
      catch: (cause) => new CodexProviderHostStartupError({ cause }),
    }),
    (host) => Effect.promise(() => host.close()),
  );
  yield* Effect.logInfo("[🔌 Provider host] Codex runtimes are hosted independently.", {
    socketPath: host.socketPath,
    baseDir: config.baseDir,
  });
  return yield* Effect.never;
});

// The host process cannot feed the server's preview scanner, so hosted agents stay untracked.
// Nor may it write the settings file its server owns; the adapter only sees defaults here.
const layerHost = Layer.mergeAll(
  IdAllocator.layer,
  McpProviderSessions.layer,
  layerAppServerClientFactory.pipe(
    Layer.provide(
      Layer.succeed(
        ProviderEventLoggers.ProviderEventLoggers,
        ProviderEventLoggers.NoOpProviderEventLoggers,
      ),
    ),
  ),
).pipe(Layer.provideMerge(Layer.mergeAll(PortScanner.layerTest, ServerSettings.layerTest())));
export const providerHostCommand = Command.make("provider-host", {
  ...sharedServerCommandFlags,
}).pipe(
  Command.withDescription("Keep Codex runtimes alive across T3 server restarts."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const logLevel = yield* GlobalFlag.LogLevel;
      const config = yield* resolveServerConfig(flags, logLevel, {
        startupPresentation: "headless",
        forceAutoBootstrapProjectFromCwd: false,
      });
      const path = yield* Path.Path;
      const socketPath =
        config.providerHostSocketPath ??
        path.join(config.baseDir, "runtime", "codex-provider-host.sock");
      return yield* runCodexProviderHost(config, socketPath).pipe(
        Effect.provide(layerHost),
        Effect.provideService(ServerConfig, config),
      );
    }),
  ),
);
