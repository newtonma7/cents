import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { sellerSchema } from "@cents/contracts";
import {
  Auth,
  AuthUnavailable,
  InvalidCredentials,
  InvalidEmailProof,
  InvalidSellerData,
  ReauthenticationRequired,
  SessionExpired,
  Unauthenticated,
  WeakPassword,
  authFailureToError,
  makeAuth,
  type AuthOperation,
} from "../apps/api/src/auth.js";
import type { ApiConfig } from "../apps/api/src/config.js";
import { HttpError } from "../apps/api/src/errors.js";

const config: ApiConfig = {
  port: 3001,
  webOrigin: "http://127.0.0.1:3000",
  supabaseUrl: "http://supabase.test",
  supabaseKey: "test-anon-key",
  r2: null,
};

const sellerA = sellerSchema.parse({ id: "11111111-1111-4111-8111-111111111111", email: "a@example.com" });
const sellerB = sellerSchema.parse({ id: "22222222-2222-4222-8222-222222222222", email: "b@example.com" });

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sessionPayload(seller: typeof sellerA) {
  return {
    access_token: `access-${seller.id}`,
    refresh_token: `refresh-${seller.id}`,
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: "bearer",
    user: { id: seller.id, email: seller.email, aud: "authenticated", role: "authenticated" },
  };
}

function authFor(
  responder: (url: URL, init: RequestInit) => Response | Promise<Response>,
  options: { session?: typeof sellerA; storageEntries?: Record<string, string> } = {},
) {
  const storageKey = "sb-test-auth-token";
  const store = new Map<string, string>(Object.entries(options.storageEntries ?? {}));
  if (options.session) store.set(storageKey, JSON.stringify(sessionPayload(options.session)));
  const client = createClient(config.supabaseUrl, config.supabaseKey, {
    auth: {
      storageKey,
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: "pkce",
      storage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => { store.set(key, value); },
        removeItem: (key) => { store.delete(key); },
      },
    },
    global: { fetch: (input, init) => Promise.resolve(responder(new URL(String(input)), init ?? {})) },
  });
  return { client, auth: makeAuth(client, config) };
}

test("requireSession is lazy, authenticates valid sellers, types failures, and preserves defects", async () => {
  const requests: URL[] = [];
  const { auth } = authFor((url) => {
    requests.push(url);
    return jsonResponse({ id: sellerA.id, email: sellerA.email, aud: "authenticated", role: "authenticated" });
  }, { session: sellerA });

  const effect = auth.requireSession();
  expect(requests).toHaveLength(0);
  const session = await Effect.runPromise(effect);
  expect(requests).toHaveLength(1);
  expect(requests[0].pathname).toBe("/auth/v1/user");
  expect(session.seller).toEqual(sellerA);

  const missing = authFor(() => jsonResponse({}, 200));
  const missingError = await Effect.runPromise(
    Effect.catchTag(missing.auth.requireSession(), "Unauthenticated", (error) => Effect.succeed(error)),
  );
  expect(missingError).toBeInstanceOf(Unauthenticated);

  for (const status of [400, 401, 403]) {
    const rejected = authFor(() => jsonResponse({ message: "rejected" }, status), { session: sellerA });
    const failure = await Effect.runPromise(
      Effect.catchTag(rejected.auth.requireSession(), "Unauthenticated", (error) => Effect.succeed(error)),
    );
    expect(failure).toBeInstanceOf(Unauthenticated);
  }

  const outage = authFor(() => jsonResponse({ message: "unavailable" }, 503), { session: sellerA });
  const outageError = await Effect.runPromise(
    Effect.catchTag(outage.auth.requireSession(), "AuthUnavailable", (error) => Effect.succeed(error)),
  );
  if (!(outageError instanceof AuthUnavailable)) throw new Error("Expected AuthUnavailable.");
  expect(outageError.operation).toBe("session");

  const malformed = authFor(() => jsonResponse({ id: "not-a-uuid", email: "bad-email" }), { session: sellerA });
  const malformedError = await Effect.runPromise(
    Effect.catchTag(malformed.auth.requireSession(), "InvalidSellerData", (error) => Effect.succeed(error)),
  );
  expect(malformedError).toBeInstanceOf(InvalidSellerData);

  const baseClient = createClient(config.supabaseUrl, config.supabaseKey);
  const nullUserClient = new Proxy(baseClient, {
    get(target, property, receiver) {
      if (property === "auth") {
        return new Proxy(target.auth, {
          get(authTarget, authProp, authReceiver) {
            if (authProp === "getUser") return () => Promise.resolve({ data: { user: null }, error: null });
            return Reflect.get(authTarget, authProp, authReceiver);
          },
        });
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const nullUserError = await Effect.runPromise(
    Effect.catchTag(makeAuth(nullUserClient, config).requireSession(), "Unauthenticated", (error) => Effect.succeed(error)),
  );
  expect(nullUserError).toBeInstanceOf(Unauthenticated);

  const sentinel = new Error("unexpected getUser defect");
  const throwingClient = new Proxy(baseClient, {
    get(target, property, receiver) {
      if (property === "auth") {
        return new Proxy(target.auth, {
          get(authTarget, authProp, authReceiver) {
            if (authProp === "getUser") return () => Promise.reject(sentinel);
            return Reflect.get(authTarget, authProp, authReceiver);
          },
        });
      }
      return Reflect.get(target, property, receiver);
    },
  });
  await expect(Effect.runPromise(makeAuth(throwingClient, config).requireSession())).rejects.toBe(sentinel);
});

test("signInWithPassword is lazy, types rejections and connection failures, and preserves defects", async () => {
  const requests: URL[] = [];
  const { auth } = authFor((url) => {
    requests.push(url);
    return jsonResponse(sessionPayload(sellerA));
  });

  const signInEffect = auth.signInWithPassword({ email: sellerA.email, password: "correct-password-123" });
  expect(requests).toHaveLength(0);
  await Effect.runPromise(signInEffect);
  expect(requests).toHaveLength(1);
  expect(requests[0].pathname).toBe("/auth/v1/token");
  expect(requests[0].searchParams.get("grant_type")).toBe("password");

  for (const code of ["invalid_credentials", "email_not_confirmed", "user_banned", "user_not_found"]) {
    const rejected = authFor(() => jsonResponse({ error_code: code, message: "denied" }, 400));
    const failure = await Effect.runPromise(Effect.catchTag(
      rejected.auth.signInWithPassword({ email: sellerA.email, password: "wrong-password-123" }),
      "InvalidCredentials",
      (error) => Effect.succeed(error),
    ));
    expect(failure).toBeInstanceOf(InvalidCredentials);
  }

  const outage = authFor(() => jsonResponse({ error_code: "unexpected_failure", message: "down" }, 503));
  const outageError = await Effect.runPromise(Effect.catchTag(
    outage.auth.signInWithPassword({ email: sellerA.email, password: "correct-password-123" }),
    "AuthUnavailable",
    (error) => Effect.succeed(error),
  ));
  if (!(outageError instanceof AuthUnavailable)) throw new Error("Expected AuthUnavailable.");
  expect(outageError.operation).toBe("password-login");

  const baseClient = createClient(config.supabaseUrl, config.supabaseKey);
  const clientWithSignIn = (fn: () => Promise<never>) => new Proxy(baseClient, {
    get(target, property, receiver) {
      if (property === "auth") {
        return new Proxy(target.auth, {
          get(authTarget, authProp, authReceiver) {
            if (authProp === "signInWithPassword") return fn;
            return Reflect.get(authTarget, authProp, authReceiver);
          },
        });
      }
      return Reflect.get(target, property, receiver);
    },
  });

  const providerError = await Effect.runPromise(Effect.catchTag(
    makeAuth(clientWithSignIn(() => Promise.reject(new Error("Provider connection failed."))), config)
      .signInWithPassword({ email: sellerA.email, password: "correct-password-123" }),
    "AuthUnavailable",
    (error) => Effect.succeed(error),
  ));
  if (!(providerError instanceof AuthUnavailable)) throw new Error("Expected AuthUnavailable.");
  expect(providerError.operation).toBe("password-login");

  const sentinel = new Error("unexpected signInWithPassword defect");
  await expect(Effect.runPromise(
    makeAuth(clientWithSignIn(() => Promise.reject(sentinel)), config)
      .signInWithPassword({ email: sellerA.email, password: "correct-password-123" }),
  )).rejects.toBe(sentinel);
});

test("updatePassword is lazy, requires a session first, and types all password-change failures", async () => {
  const requests: Array<{ method: string; path: string }> = [];
  const { auth } = authFor((url, init) => {
    const method = init.method ?? "GET";
    requests.push({ method, path: url.pathname });
    return jsonResponse({ id: sellerA.id, email: sellerA.email, aud: "authenticated", role: "authenticated" });
  }, { session: sellerA });

  const effect = auth.updatePassword("new-valid-password-123");
  expect(requests).toHaveLength(0);
  await Effect.runPromise(effect);
  expect(requests).toEqual([
    { method: "GET", path: "/auth/v1/user" },
    { method: "PUT", path: "/auth/v1/user" },
  ]);

  let unauthedUpdateCalls = 0;
  const unauthed = authFor((_url, init) => {
    if (init.method === "PUT") unauthedUpdateCalls += 1;
    return jsonResponse({}, 401);
  });
  const unauthedError = await Effect.runPromise(Effect.catchTag(
    unauthed.auth.updatePassword("new-valid-password-123"),
    "Unauthenticated",
    (error) => Effect.succeed(error),
  ));
  expect(unauthedError).toBeInstanceOf(Unauthenticated);
  expect(unauthedUpdateCalls).toBe(0);

  const updateResponding = (updateResponse: () => Response) => authFor((_url, init) => {
    if (init.method === "PUT") return updateResponse();
    return jsonResponse({ id: sellerA.id, email: sellerA.email, aud: "authenticated", role: "authenticated" });
  }, { session: sellerA });

  for (const body of [{ status: 401, data: { message: "expired" } }, { status: 403, data: { error_code: "bad_jwt", message: "bad" } }]) {
    const failure = await Effect.runPromise(Effect.catchTag(
      updateResponding(() => jsonResponse(body.data, body.status)).auth.updatePassword("new-valid-password-123"),
      "SessionExpired",
      (error) => Effect.succeed(error),
    ));
    expect(failure).toBeInstanceOf(SessionExpired);
  }

  for (const code of ["weak_password", "same_password"]) {
    const failure = await Effect.runPromise(Effect.catchTag(
      updateResponding(() => jsonResponse({ error_code: code, message: "weak" }, 422)).auth.updatePassword("new-valid-password-123"),
      "WeakPassword",
      (error) => Effect.succeed(error),
    ));
    expect(failure).toBeInstanceOf(WeakPassword);
  }

  for (const code of ["reauthentication_needed", "reauthentication_not_valid", "insufficient_aal", "mfa_verification_failed"]) {
    const failure = await Effect.runPromise(Effect.catchTag(
      updateResponding(() => jsonResponse({ error_code: code, message: "reauth" }, 403)).auth.updatePassword("new-valid-password-123"),
      "ReauthenticationRequired",
      (error) => Effect.succeed(error),
    ));
    expect(failure).toBeInstanceOf(ReauthenticationRequired);
  }

  const outageError = await Effect.runPromise(Effect.catchTag(
    updateResponding(() => jsonResponse({ message: "down" }, 503)).auth.updatePassword("new-valid-password-123"),
    "AuthUnavailable",
    (error) => Effect.succeed(error),
  ));
  if (!(outageError instanceof AuthUnavailable)) throw new Error("Expected AuthUnavailable.");
  expect(outageError.operation).toBe("password-change");

  const baseClient = createClient(config.supabaseUrl, config.supabaseKey);
  const throwingUpdateClient = new Proxy(baseClient, {
    get(target, property, receiver) {
      if (property === "auth") {
        return new Proxy(target.auth, {
          get(authTarget, authProp, authReceiver) {
            if (authProp === "getUser") {
              return () => Promise.resolve({
                data: { user: { id: sellerA.id, email: sellerA.email } },
                error: null,
              });
            }
            if (authProp === "updateUser") return () => Promise.reject(new Error("socket reset"));
            return Reflect.get(authTarget, authProp, authReceiver);
          },
        });
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const thrownError = await Effect.runPromise(Effect.catchTag(
    makeAuth(throwingUpdateClient, config).updatePassword("new-valid-password-123"),
    "AuthUnavailable",
    (error) => Effect.succeed(error),
  ));
  if (!(thrownError instanceof AuthUnavailable)) throw new Error("Expected AuthUnavailable.");
  expect(thrownError.operation).toBe("password-change");
});

test("signOut, sendMagicLink, and confirmEmail are lazy and type their failures", async () => {
  const logoutRequests: URL[] = [];
  const logoutOk = authFor((url) => {
    logoutRequests.push(url);
    return new Response(null, { status: 204 });
  }, { session: sellerA });
  const logoutEffect = logoutOk.auth.signOut();
  expect(logoutRequests).toHaveLength(0);
  await Effect.runPromise(logoutEffect);
  expect(logoutRequests).toHaveLength(1);
  expect(logoutRequests[0].pathname).toBe("/auth/v1/logout");
  expect(logoutRequests[0].searchParams.get("scope")).toBe("local");

  const logoutFail = authFor(() => jsonResponse({ message: "down" }, 503), { session: sellerA });
  const logoutError = await Effect.runPromise(Effect.catchTag(
    logoutFail.auth.signOut(),
    "AuthUnavailable",
    (error) => Effect.succeed(error),
  ));
  if (!(logoutError instanceof AuthUnavailable)) throw new Error("Expected AuthUnavailable.");
  expect(logoutError.operation).toBe("logout");

  const otpRequests: Array<{ url: URL; body: unknown }> = [];
  const otpOk = authFor((url, init) => {
    otpRequests.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
    return jsonResponse({});
  });
  const otpEffect = otpOk.auth.sendMagicLink(sellerA.email);
  expect(otpRequests).toHaveLength(0);
  await Effect.runPromise(otpEffect);
  expect(otpRequests).toHaveLength(1);
  expect(otpRequests[0].url.pathname).toBe("/auth/v1/otp");
  expect(otpRequests[0].url.searchParams.get("redirect_to")).toBe(config.webOrigin + "/auth/confirm");
  expect(otpRequests[0].body).toMatchObject({ email: sellerA.email, create_user: true });

  const otpFail = authFor(() => jsonResponse({ message: "down" }, 503));
  const otpError = await Effect.runPromise(Effect.catchTag(
    otpFail.auth.sendMagicLink(sellerA.email),
    "AuthUnavailable",
    (error) => Effect.succeed(error),
  ));
  if (!(otpError instanceof AuthUnavailable)) throw new Error("Expected AuthUnavailable.");
  expect(otpError.operation).toBe("magic-link");

  const confirmRequests: Array<{ url: URL; body: unknown }> = [];
  const pkceOk = authFor((url, init) => {
    confirmRequests.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
    return jsonResponse(sessionPayload(sellerA));
  }, { storageEntries: { "sb-test-auth-token-code-verifier": JSON.stringify("verifier-123") } });
  const pkceEffect = pkceOk.auth.confirmEmail({ kind: "code", value: "auth-code-1" });
  expect(confirmRequests).toHaveLength(0);
  await Effect.runPromise(pkceEffect);
  expect(confirmRequests).toHaveLength(1);
  expect(confirmRequests[0].url.pathname).toBe("/auth/v1/token");
  expect(confirmRequests[0].url.searchParams.get("grant_type")).toBe("pkce");

  const flowId = "0123456789abcdef0123456789abcdef";
  const flowOk = authFor((url, init) => {
    confirmRequests.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
    return jsonResponse(sessionPayload(sellerA));
  }, { storageEntries: { [`sb-test-auth-token-flow-${flowId}-code-verifier`]: JSON.stringify("verifier-flow") } });
  await Effect.runPromise(flowOk.auth.confirmEmail({ kind: "code", value: "auth-code-2", flowId }));
  expect(confirmRequests).toHaveLength(2);
  expect(confirmRequests[1].body).toMatchObject({ auth_code: "auth-code-2", code_verifier: "verifier-flow" });

  const hashRequests: Array<{ url: URL; body: unknown }> = [];
  const hashOk = authFor((url, init) => {
    hashRequests.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
    return jsonResponse(sessionPayload(sellerA));
  });
  await Effect.runPromise(hashOk.auth.confirmEmail({ kind: "hash", value: "token-hash-1" }));
  expect(hashRequests).toHaveLength(1);
  expect(hashRequests[0].url.pathname).toBe("/auth/v1/verify");
  expect(hashRequests[0].body).toMatchObject({ token_hash: "token-hash-1", type: "email" });

  for (const status of [400, 401, 403, 422]) {
    const invalidProof = authFor(() => jsonResponse({ message: "invalid" }, status));
    const failure = await Effect.runPromise(Effect.catchTag(
      invalidProof.auth.confirmEmail({ kind: "hash", value: "expired-hash" }),
      "InvalidEmailProof",
      (error) => Effect.succeed(error),
    ));
    expect(failure).toBeInstanceOf(InvalidEmailProof);
  }

  const confirmOutage = authFor(() => jsonResponse({ message: "down" }, 503));
  const confirmError = await Effect.runPromise(Effect.catchTag(
    confirmOutage.auth.confirmEmail({ kind: "hash", value: "valid-hash" }),
    "AuthUnavailable",
    (error) => Effect.succeed(error),
  ));
  if (!(confirmError instanceof AuthUnavailable)) throw new Error("Expected AuthUnavailable.");
  expect(confirmError.operation).toBe("confirm");
});

test("authFailureToError maps every AuthFailure variant to the exact HTTP or internal error", () => {
  const expectHttp = (error: Error, status: number, message: string) => {
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(status);
    expect(error.message).toBe(message);
  };

  expectHttp(authFailureToError(new Unauthenticated()), 401, "Sign in to save a draft.");
  expectHttp(authFailureToError(new Unauthenticated(), "Sign in to change your password."), 401, "Sign in to change your password.");
  expectHttp(authFailureToError(new InvalidCredentials()), 401, "Email or password is incorrect.");
  expectHttp(authFailureToError(new SessionExpired()), 401, "Your session is no longer valid. Sign in again before changing your password.");
  expectHttp(authFailureToError(new WeakPassword()), 422, "Choose a different password that meets the account requirements.");
  expectHttp(
    authFailureToError(new ReauthenticationRequired()),
    403,
    "Sign out, then sign in again with a fresh magic link. Complete any additional verification if prompted.",
  );
  expectHttp(authFailureToError(new InvalidEmailProof()), 401, "That sign-in link is invalid or expired.");

  const sellerError = authFailureToError(new InvalidSellerData());
  expect(sellerError).not.toBeInstanceOf(HttpError);
  expect(sellerError.message).toBe("Invalid seller data.");

  const expectedUnavailable: Record<AuthOperation, string> = {
    session: "Sign-in is temporarily unavailable. Try again.",
    "password-login": "Sign-in is temporarily unavailable. Try again.",
    "password-change": "We could not change your password. Try again.",
    logout: "We could not complete sign out. Try again.",
    "magic-link": "We could not send that link. Try again.",
    confirm: "Sign-in is temporarily unavailable. Try again.",
  };
  for (const [operation, message] of Object.entries(expectedUnavailable) as Array<[AuthOperation, string]>) {
    expectHttp(authFailureToError(new AuthUnavailable({ operation })), 503, message);
  }
});

test("concurrent Auth services isolate sessions per seller without cross-seller leakage", async () => {
  const pending: Array<{ seller: typeof sellerA; release: () => void }> = [];
  let arrivals = 0;
  let bothArrived!: () => void;
  const waitBoth = new Promise<void>((resolve) => { bothArrived = resolve; });

  const makeService = (seller: typeof sellerA) => authFor(
    () => new Promise<Response>((resolve) => {
      pending.push({
        seller,
        release: () => resolve(jsonResponse({
          id: seller.id,
          email: seller.email,
          aud: "authenticated",
          role: "authenticated",
        })),
      });
      if (++arrivals === 2) bothArrived();
    }),
    { session: seller },
  ).auth;

  const serviceA = makeService(sellerA);
  const serviceB = makeService(sellerB);
  const program = Effect.gen(function* () {
    const auth = yield* Auth;
    return yield* auth.requireSession();
  });

  let settledA = false;
  const runA = Effect.runPromise(Effect.provideService(program, Auth, serviceA))
    .then((session) => { settledA = true; return session; });
  const runB = Effect.runPromise(Effect.provideService(program, Auth, serviceB));

  await waitBoth;
  pending[1].release();
  expect((await runB).seller).toEqual(sellerB);
  expect(settledA).toBe(false);
  pending[0].release();
  expect((await runA).seller).toEqual(sellerA);
});
