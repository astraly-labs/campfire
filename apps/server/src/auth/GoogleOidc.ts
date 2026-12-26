import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as UrlParams from "effect/http/UrlParams";
import { createRemoteJWKSet, jwtVerify } from "jose";

import type { GoogleOidcConfig } from "../config.ts";
import { timingSafeEqualBase64Url } from "./utils.ts";

export const GOOGLE_OIDC_TRANSACTION_COOKIE = "campfire_google_oidc";
const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const TRANSACTION_TTL_MS = 10 * 60 * 1_000;
const MAX_PENDING_TRANSACTIONS = 128;

export interface GoogleOidcIdentity {
  readonly subject: string;
  readonly googleSubject: string;
  readonly email: string;
  readonly displayName: string;
  /** Google's `hd` claim, present only for accounts an organization manages. */
  readonly hostedDomain?: string;
  readonly profilePictureUrl?: string;
}

export interface GoogleOidcAuthorizationRequest {
  readonly authorizationUrl: URL;
  readonly binding: string;
  readonly expiresAtMs: number;
}

interface PendingTransaction {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly binding: string;
  readonly returnTo: string;
  readonly expiresAtMs: number;
}

export class GoogleOidcTransactionError extends Schema.TaggedError<GoogleOidcTransactionError>()(
  "GoogleOidcTransactionError",
  {
    reason: Schema.Literals([
      "invalid_return_to",
      "invalid_state",
      "expired_or_replayed",
      "too_many_pending",
    ]),
  },
) {
  override get message(): string {
    return `Google OIDC transaction failed: ${this.reason}.`;
  }
}

export class GoogleOidcTokenError extends Schema.TaggedError<GoogleOidcTokenError>()(
  "GoogleOidcTokenError",
  {
    reason: Schema.Literals([
      "exchange_failed",
      "invalid_token_response",
      "invalid_id_token",
      "nonce_mismatch",
      "unverified_email",
      "invalid_identity",
    ]),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Google OIDC token validation failed: ${this.reason}.`;
  }
}

export class GoogleOidcIdentityNotAllowedError extends Schema.TaggedError<GoogleOidcIdentityNotAllowedError>()(
  "GoogleOidcIdentityNotAllowedError",
  { email: Schema.String },
) {
  override get message(): string {
    return "This Google identity is not allowed to access Campfire.";
  }
}

export type GoogleOidcError =
  | GoogleOidcTransactionError
  | GoogleOidcTokenError
  | GoogleOidcIdentityNotAllowedError;

export interface GoogleOidcTokenClient<R = never> {
  readonly exchangeAndVerify: (input: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly nonce: string;
  }) => Effect.Effect<GoogleOidcIdentity, GoogleOidcTokenError, R>;
}

export interface GoogleOidcFlow<R = never> {
  readonly begin: (
    returnTo?: string,
  ) => Effect.Effect<GoogleOidcAuthorizationRequest, GoogleOidcTransactionError>;
  readonly complete: (input: {
    readonly code: string;
    readonly state: string;
    readonly binding: string | undefined;
  }) => Effect.Effect<
    { readonly identity: GoogleOidcIdentity; readonly returnTo: string },
    GoogleOidcError,
    R
  >;
}

function normalizeReturnTo(value: string | undefined): string | undefined {
  if (value === undefined || value.length === 0) {
    return "/";
  }
  if (!value.startsWith("/") || value.startsWith("//") || value.length > 2_048) {
    return undefined;
  }
  const base = new URL("https://campfire.invalid/");
  const resolved = new URL(value, base);
  if (resolved.origin !== base.origin) {
    return undefined;
  }
  return `${resolved.pathname}${resolved.search}${resolved.hash}`;
}

// Anyone can open a personal Google account on a company address and keep it after leaving, so a
// domain match counts only for an account an organization manages.
const isAllowedIdentity = (config: GoogleOidcConfig, identity: GoogleOidcIdentity): boolean => {
  const email = identity.email.toLowerCase();
  return (
    config.allowedEmails.includes(email) ||
    (identity.hostedDomain !== undefined &&
      config.allowedDomains.includes(email.slice(email.lastIndexOf("@") + 1)))
  );
};

export const makeGoogleOidcFlow = Effect.fn("GoogleOidc.makeFlow")(function* <R>(
  config: GoogleOidcConfig,
  tokenClient: GoogleOidcTokenClient<R>,
) {
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const randomBase64Url = (bytes = 32) =>
    random.randomBytes(bytes).pipe(Effect.map(Base64Url.encode));
  const pending = yield* Ref.make(new Map<string, PendingTransaction>());

  const begin: GoogleOidcFlow<R>["begin"] = Effect.fn("GoogleOidcFlow.begin")(function* (returnTo) {
    const normalizedReturnTo = normalizeReturnTo(returnTo);
    if (normalizedReturnTo === undefined) {
      return yield* new GoogleOidcTransactionError({ reason: "invalid_return_to" });
    }
    const now = yield* Clock.currentTimeMillis;
    const transaction: PendingTransaction = {
      state: yield* randomBase64Url(),
      nonce: yield* randomBase64Url(),
      codeVerifier: yield* randomBase64Url(48),
      binding: yield* randomBase64Url(),
      returnTo: normalizedReturnTo,
      expiresAtMs: now + TRANSACTION_TTL_MS,
    };
    const accepted = yield* Ref.modify(pending, (current) => {
      const next = new Map(Array.from(current).filter(([, entry]) => entry.expiresAtMs > now));
      if (next.size >= MAX_PENDING_TRANSACTIONS) {
        return [false, next] as const;
      }
      next.set(transaction.state, transaction);
      return [true, next] as const;
    });
    if (!accepted) {
      return yield* new GoogleOidcTransactionError({ reason: "too_many_pending" });
    }

    const authorizationUrl = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
    authorizationUrl.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri.toString(),
      response_type: "code",
      scope: "openid email profile",
      state: transaction.state,
      nonce: transaction.nonce,
      code_challenge: yield* digest
        .digest(Digest.sha256, new TextEncoder().encode(transaction.codeVerifier))
        .pipe(Effect.map(Base64Url.encode)),
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    return {
      authorizationUrl,
      binding: transaction.binding,
      expiresAtMs: transaction.expiresAtMs,
    };
  });

  const complete: GoogleOidcFlow<R>["complete"] = Effect.fn("GoogleOidcFlow.complete")(
    function* (input) {
      if (!input.state || !input.code || !input.binding) {
        return yield* new GoogleOidcTransactionError({ reason: "invalid_state" });
      }
      const now = yield* Clock.currentTimeMillis;
      const transaction = yield* Ref.modify(pending, (current) => {
        const candidate = current.get(input.state);
        const next = new Map(current);
        next.delete(input.state);
        return [candidate, next] as const;
      });
      if (
        transaction === undefined ||
        transaction.expiresAtMs <= now ||
        !timingSafeEqualBase64Url(transaction.binding, input.binding)
      ) {
        return yield* new GoogleOidcTransactionError({ reason: "expired_or_replayed" });
      }

      const identity = yield* tokenClient.exchangeAndVerify({
        code: input.code,
        codeVerifier: transaction.codeVerifier,
        nonce: transaction.nonce,
      });
      if (!isAllowedIdentity(config, identity)) {
        return yield* new GoogleOidcIdentityNotAllowedError({ email: identity.email });
      }
      const linkedSubject = config.accountLinks.get(identity.email.toLowerCase());
      return {
        identity: linkedSubject === undefined ? identity : { ...identity, subject: linkedSubject },
        returnTo: transaction.returnTo,
      };
    },
  );

  return { begin, complete };
});

const GoogleTokenResponse = Schema.Struct({
  id_token: Schema.String,
});
const decodeGoogleTokenResponse = Schema.decodeUnknownEffect(GoogleTokenResponse);

const makeGoogleOidcTokenClient = Effect.fn("makeGoogleOidcTokenClient")(function* (
  config: GoogleOidcConfig,
): Effect.fn.Return<GoogleOidcTokenClient, never, HttpClient.HttpClient> {
  const httpClient = yield* HttpClient.HttpClient;
  return {
    exchangeAndVerify: Effect.fn("GoogleOidcTokenClient.exchangeAndVerify")(function* (input) {
      const response = yield* httpClient
        .post(GOOGLE_TOKEN_ENDPOINT, {
          body: HttpBody.urlParams(
            UrlParams.fromInput({
              client_id: config.clientId,
              client_secret: config.clientSecret,
              code: input.code,
              code_verifier: input.codeVerifier,
              grant_type: "authorization_code",
              redirect_uri: config.redirectUri.toString(),
            }),
          ),
        })
        .pipe(
          Effect.mapError(
            (cause) => new GoogleOidcTokenError({ reason: "exchange_failed", cause }),
          ),
        );
      if (response.status < 200 || response.status >= 300) {
        return yield* new GoogleOidcTokenError({ reason: "exchange_failed" });
      }
      const tokenResponse = yield* response.json.pipe(
        Effect.mapError(
          (cause) => new GoogleOidcTokenError({ reason: "invalid_token_response", cause }),
        ),
        Effect.flatMap(decodeGoogleTokenResponse),
        Effect.mapError(
          (cause) => new GoogleOidcTokenError({ reason: "invalid_token_response", cause }),
        ),
      );
      const verified = yield* Effect.tryPromise({
        try: () =>
          jwtVerify(tokenResponse.id_token, GOOGLE_JWKS, {
            audience: config.clientId,
            issuer: ["https://accounts.google.com", "accounts.google.com"],
          }),
        catch: (cause) => new GoogleOidcTokenError({ reason: "invalid_id_token", cause }),
      });
      const claims = verified.payload;
      if (claims.nonce !== input.nonce) {
        return yield* new GoogleOidcTokenError({ reason: "nonce_mismatch" });
      }
      if (claims.email_verified !== true) {
        return yield* new GoogleOidcTokenError({ reason: "unverified_email" });
      }
      if (typeof claims.sub !== "string" || typeof claims.email !== "string") {
        return yield* new GoogleOidcTokenError({ reason: "invalid_identity" });
      }
      const email = claims.email.trim().toLowerCase();
      if (!email) {
        return yield* new GoogleOidcTokenError({ reason: "invalid_identity" });
      }
      const displayName =
        typeof claims.name === "string" && claims.name.trim().length > 0
          ? claims.name.trim()
          : email;
      return {
        subject: `google:${claims.sub}`,
        googleSubject: claims.sub,
        email,
        displayName,
        ...(typeof claims.hd === "string" && claims.hd.length > 0
          ? { hostedDomain: claims.hd }
          : {}),
        ...(typeof claims.picture === "string" && claims.picture.length > 0
          ? { profilePictureUrl: claims.picture }
          : {}),
      } satisfies GoogleOidcIdentity;
    }),
  };
});

const productionFlows = new WeakMap<GoogleOidcConfig, GoogleOidcFlow<HttpClient.HttpClient>>();

export const googleOidcFlowForConfig = Effect.fn("GoogleOidc.flowForConfig")(function* (
  config: GoogleOidcConfig,
) {
  const cached = productionFlows.get(config);
  if (cached !== undefined) return cached;
  const tokenClient: GoogleOidcTokenClient<HttpClient.HttpClient> = {
    exchangeAndVerify: (input) =>
      makeGoogleOidcTokenClient(config).pipe(
        Effect.flatMap((client) => client.exchangeAndVerify(input)),
      ),
  };
  const flow = yield* makeGoogleOidcFlow(config, tokenClient);
  productionFlows.set(config, flow);
  return flow;
});

export function googleOidcBindingCookie(input: {
  readonly binding: string;
  readonly secure: boolean;
}): string {
  return [
    `${GOOGLE_OIDC_TRANSACTION_COOKIE}=${encodeURIComponent(input.binding)}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/auth/google",
    `Max-Age=${Math.floor(TRANSACTION_TTL_MS / 1_000)}`,
    ...(input.secure ? ["Secure"] : []),
  ].join("; ");
}
