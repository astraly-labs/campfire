import { managedCodexHomePath } from "./CodexManagedHome.ts";
import { resolveManagedCodexHomeLayout } from "./CodexManagedHome.ts";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ProviderSetupError } from "@t3tools/contracts/providerSetup";
import { CodexSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import { resolveLocalOrigin } from "../startupAccess.ts";
import * as CodexManagedTokenBroker from "./CodexManagedTokenBroker.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { resolveSelfInvocation, selfInvocationArgs } from "@t3tools/shared/nodeRuntime";
import * as CodexInstallation from "./CodexInstallation.ts";
import { makeCodexChatGptAuth } from "./CodexChatGptAuth.ts";
import { COMMAND_TIMEOUT_MS, TOKEN_REFRESH_INTERVAL_MS } from "./CodexManagedTokenProtocol.ts";
import { materializeCodexShadowHome, withCodexSqliteHome } from "./Drivers/CodexHomeLayout.ts";

export interface CodexEffectiveRuntime {
  readonly config: CodexSettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly revision: string;
}
const decodeSettings = Schema.decodeSync(CodexSettings);
const MANAGED_TOKEN_COMMAND = "__managed-chatgpt-token";
export const managedCodexLaunchArgs = (command: string, args: ReadonlyArray<string>) =>
  [
    'model_provider="openai_token_sharing"',
    // Codex persists this provider ID in rollouts and needs it unchanged to resume.
    `model_providers.openai_token_sharing={name="OpenAI Token Sharing",base_url="https://api.openai.com/v1",model_catalog_url="https://api.openai.com/v1/models",wire_api="responses",requires_openai_auth=false,supports_websockets=false,auth={command=${JSON.stringify(command)},args=${JSON.stringify(args)},timeout_ms=${COMMAND_TIMEOUT_MS},refresh_interval_ms=${TOKEN_REFRESH_INTERVAL_MS}}}`,
    "features.api_key_model_discovery=true",
    "features.multi_agent=false",
    "features.multi_agent_v2=false",
    // Catalog models declaring multi_agent_version still get agent tools without this.
    "agents.enabled=false",
  ]
    .map((value) => `-c ${JSON.stringify(value)}`)
    .join(" ");

const decodeConfigValue = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));
const decodeTokenCommand = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.Array(Schema.String)])),
);
const JSON_STRING = String.raw`"(?:[^"\\]|\\.)*"`;
const CONFIG_VALUE = new RegExp(String.raw`-c (${JSON_STRING})`, "gu");
const TOKEN_COMMAND = new RegExp(
  String.raw`auth=\{command=(${JSON_STRING}),args=(\[(?:${JSON_STRING},?)*\]),`,
  "u",
);
// Only the exact arguments that managedCodexLaunchArgs builds route a login through the broker.
const managedTokenArgs = (launchArgs: string) => {
  const provider = Array.from(launchArgs.matchAll(CONFIG_VALUE), ([, value]) =>
    Option.getOrUndefined(decodeConfigValue(value)),
  )[1];
  const match = provider === undefined ? null : TOKEN_COMMAND.exec(provider);
  const command = match ? decodeTokenCommand(`[${match[1]},${match[2]}]`) : Option.none();
  return Option.isSome(command) && managedCodexLaunchArgs(...command.value) === launchArgs
    ? command.value[1]
    : undefined;
};
const LOGIN_OVERRIDES = [
  "ACCESS_TOKEN",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "T3CODE_CODEX_LAUNCH_ARGS",
];

/** The login that a managed instance may run with. */
export interface ManagedCodexIdentity {
  readonly instanceId: ProviderInstanceId;
  readonly homePath: string;
  /** The exact token route of the server that owns the instance. A provider host has none. */
  readonly route?: { readonly launchArgs: string; readonly profileKey: string };
}

/** Why a runtime cannot run a managed instance, or undefined when it only uses that instance's own login. */
export const managedCodexRuntimeProblem = (
  expected: ManagedCodexIdentity,
  runtime: CodexEffectiveRuntime,
): string | undefined => {
  if (runtime.config.setupMode !== "managed")
    return `Codex instance ${expected.instanceId} received a runtime that is not managed.`;
  if (
    runtime.config.homePath !== expected.homePath ||
    runtime.environment.CODEX_HOME !== expected.homePath
  )
    return `Managed Codex instance ${expected.instanceId} runs only with its own Codex home ${expected.homePath}.`;
  const override = LOGIN_OVERRIDES.find((name) => runtime.environment[name] !== undefined);
  if (override !== undefined)
    return `The managed Codex runtime sets ${override}, which can move Codex to another login.`;
  if (expected.route !== undefined)
    return runtime.config.launchArgs === expected.route.launchArgs &&
      runtime.revision === expected.route.profileKey
      ? undefined
      : `Managed Codex instance ${expected.instanceId} must get its login from this server's T3 token broker for its signed-in profile.`;
  // The self-invocation entrypoint, if any, precedes the token command and its four arguments.
  const args = managedTokenArgs(runtime.config.launchArgs) ?? [];
  const [command, , instanceId, , profileKey] = args.slice(-5);
  if (
    args.length > 6 ||
    command !== MANAGED_TOKEN_COMMAND ||
    instanceId !== expected.instanceId ||
    profileKey !== runtime.revision
  )
    return `Managed Codex instance ${expected.instanceId} must get its login from the T3 token broker for this instance and its signed-in profile.`;
  return undefined;
};

export const makeCodexManagedRuntime = Effect.fn("makeCodexManagedRuntime")(function* (options: {
  readonly instanceId: ProviderInstanceId;
  readonly enabled: boolean;
  readonly environment: NodeJS.ProcessEnv;
  readonly config: CodexSettings;
}) {
  const installation = yield* CodexInstallation.CodexInstallation;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const broker = yield* CodexManagedTokenBroker.CodexManagedTokenBroker;
  const environmentIdentity = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const environmentId = yield* environmentIdentity.getEnvironmentId;
  const invocation = yield* resolveSelfInvocation();
  const auth = yield* makeCodexChatGptAuth({
    instanceId: options.instanceId,
    defaultReturnUrl: new URL(
      "/welcome",
      config.devUrl ?? resolveLocalOrigin(config.host, config.port),
    ).toString(),
  });
  const homeLayout = yield* resolveManagedCodexHomeLayout(
    config.stateDir,
    options.instanceId,
    options.config,
  );
  const homePath = managedCodexHomePath(homeLayout);
  const brokerEndpoint = broker.endpoint.pipe(
    Effect.mapError(
      (cause) =>
        new ProviderSetupError({
          instanceId: options.instanceId,
          operation: "runtime",
          detail:
            "Could not prepare the private managed Codex token listener. Restart T3 and retry.",
          cause,
        }),
    ),
  );
  const tokenRoute = (endpoint: string, profileKey: string) =>
    managedCodexLaunchArgs(
      invocation.command,
      selfInvocationArgs(invocation, [
        MANAGED_TOKEN_COMMAND,
        endpoint,
        options.instanceId,
        environmentId,
        profileKey,
      ]),
    );
  const resolve = Effect.gen(function* () {
    // Establish renewal availability before auth.access can consume a refresh token.
    const endpoint = yield* brokerEndpoint;
    const executable = yield* installation.acquire().pipe(
      Effect.mapError(
        (cause) =>
          new ProviderSetupError({
            instanceId: options.instanceId,
            operation: "install",
            detail: "Set up managed Codex before starting a session.",
            cause,
          }),
      ),
    );
    const credentials = yield* auth.access;
    const profileKey = yield* auth.profileKey(credentials);
    yield* materializeCodexShadowHome(homeLayout).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        (cause) =>
          new ProviderSetupError({
            instanceId: options.instanceId,
            operation: "runtime",
            detail: cause.message,
          }),
      ),
    );
    yield* fs.makeDirectory(homePath, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderSetupError({
            instanceId: options.instanceId,
            operation: "runtime",
            detail: "Could not prepare the managed Codex runtime.",
            cause,
          }),
      ),
    );
    // Ambient CLI overrides cannot redirect a T3-owned token to a different provider.
    const environment: NodeJS.ProcessEnv = {
      ...withCodexSqliteHome(homeLayout, options.environment),
      CODEX_HOME: homePath,
    };
    delete environment.ACCESS_TOKEN;
    delete environment.T3CODE_CODEX_LAUNCH_ARGS;
    delete environment.OPENAI_API_KEY;
    delete environment.OPENAI_BASE_URL;
    return {
      config: decodeSettings({
        enabled: options.enabled,
        setupMode: "managed",
        binaryPath: executable.executablePath,
        homePath,
        launchArgs: tokenRoute(endpoint, profileKey),
      }),
      environment,
      revision: profileKey,
    } satisfies CodexEffectiveRuntime;
  });
  // Built again from the broker and the saved profile, so a runtime from elsewhere fails the check.
  const identity = Effect.gen(function* () {
    const endpoint = yield* brokerEndpoint;
    const saved = yield* auth.read;
    if (Option.isNone(saved))
      return yield* new ProviderSetupError({
        instanceId: options.instanceId,
        operation: "runtime",
        detail: "Sign in with ChatGPT to use managed Codex.",
      });
    const profileKey = yield* auth.profileKey(saved.value);
    return {
      instanceId: options.instanceId,
      homePath,
      route: { launchArgs: tokenRoute(endpoint, profileKey), profileKey },
    } satisfies ManagedCodexIdentity;
  });
  return { auth, resolve, identity, installation, homePath, homeLayout };
});
