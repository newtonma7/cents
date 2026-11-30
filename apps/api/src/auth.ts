import { createServerClient } from "@supabase/ssr";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { parse, serialize } from "cookie";
import { Context, Data, Effect } from "effect";
import type { Request, Response } from "express";
import { sellerSchema, type Seller } from "@cents/contracts";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./errors.js";
import { providerFetch } from "./provider-fetch.js";

export function requestClient(req: Request, res: Response, config: ApiConfig) {
    const cookies = parse(req.headers.cookie ?? "");
    const secure = new URL(config.webOrigin).protocol === "https:";
    return createServerClient(config.supabaseUrl, config.supabaseKey, {
        global: { fetch: providerFetch },
        cookieOptions: { httpOnly: true, secure, sameSite: "lax", path: "/" },
        cookies: {
            getAll: () => Object.entries(cookies).flatMap(([name, value]) =>
                value === undefined ? [] : [{ name, value }]),
            setAll: (updates) => {
                for (const { name, value, options } of updates) {
                    cookies[name] = value;
                    res.append("Set-Cookie", serialize(name, value, {
                        ...options,
                        domain: undefined,
                        httpOnly: true,
                        secure,
                        sameSite: "lax",
                        path: "/",
                    }));
                }
            },
        },
    });
}

export type SessionClient = ReturnType<typeof requestClient>;
export type AuthSession = { readonly client: SessionClient; readonly seller: Seller };
export type EmailProof =
    | { readonly kind: "code"; readonly value: string; readonly flowId?: string }
    | { readonly kind: "hash"; readonly value: string };
export type AuthOperation =
    | "session"
    | "password-login"
    | "password-change"
    | "logout"
    | "magic-link"
    | "confirm";

export class Unauthenticated extends Data.TaggedError("Unauthenticated") {}
export class InvalidCredentials extends Data.TaggedError("InvalidCredentials") {}
export class SessionExpired extends Data.TaggedError("SessionExpired") {}
export class WeakPassword extends Data.TaggedError("WeakPassword") {}
export class ReauthenticationRequired extends Data.TaggedError("ReauthenticationRequired") {}
export class InvalidEmailProof extends Data.TaggedError("InvalidEmailProof") {}
export class InvalidSellerData extends Data.TaggedError("InvalidSellerData") {}
export class AuthUnavailable extends Data.TaggedError("AuthUnavailable")<{
    readonly operation: AuthOperation;
}> {}

export type AuthFailure =
    | Unauthenticated
    | InvalidCredentials
    | SessionExpired
    | WeakPassword
    | ReauthenticationRequired
    | InvalidEmailProof
    | InvalidSellerData
    | AuthUnavailable;

export class Auth extends Context.Service<Auth, {
    readonly requireSession: () => Effect.Effect<
        AuthSession,
        Unauthenticated | InvalidSellerData | AuthUnavailable
    >;
    readonly signInWithPassword: (credentials: {
        readonly email: string;
        readonly password: string;
    }) => Effect.Effect<void, InvalidCredentials | AuthUnavailable>;
    readonly updatePassword: (password: string) => Effect.Effect<
        void,
        | Unauthenticated
        | InvalidSellerData
        | SessionExpired
        | WeakPassword
        | ReauthenticationRequired
        | AuthUnavailable
    >;
    readonly signOut: () => Effect.Effect<void, AuthUnavailable>;
    readonly sendMagicLink: (email: string) => Effect.Effect<void, AuthUnavailable>;
    readonly confirmEmail: (
        proof: EmailProof,
    ) => Effect.Effect<void, InvalidEmailProof | AuthUnavailable>;
}>()("@cents/api/auth/Auth") {}

const accountRejectionCodes = new Set([
    "invalid_credentials",
    "email_not_confirmed",
    "user_banned",
    "user_not_found",
]);
const reauthenticationCodes = new Set([
    "reauthentication_needed",
    "reauthentication_not_valid",
    "insufficient_aal",
    "mfa_verification_failed",
]);
const unavailableMessages: Record<AuthOperation, string> = {
    session: "Sign-in is temporarily unavailable. Try again.",
    "password-login": "Sign-in is temporarily unavailable. Try again.",
    "password-change": "We could not change your password. Try again.",
    logout: "We could not complete sign out. Try again.",
    "magic-link": "We could not send that link. Try again.",
    confirm: "Sign-in is temporarily unavailable. Try again.",
};

export function makeAuth(client: SessionClient, config: ApiConfig): Auth["Service"] {
    const requireSession: Auth["Service"]["requireSession"] = () => Effect.gen(function* () {
        const { data: { user }, error } = yield* Effect.promise(() => client.auth.getUser());
        if (error) {
            if (
                isAuthSessionMissingError(error)
                || [400, 401, 403].includes(error.status ?? 0)
            ) {
                return yield* new Unauthenticated();
            }
            return yield* new AuthUnavailable({ operation: "session" });
        }
        if (!user) {
            return yield* new Unauthenticated();
        }
        const seller = yield* Effect.try({
            try: () => sellerSchema.parse({ id: user.id, email: user.email }),
            catch: () => new InvalidSellerData(),
        });
        return { client, seller };
    });

    return {
        requireSession,
        signInWithPassword: (credentials) => Effect.gen(function* () {
            const { error } = yield* Effect.catch(
                Effect.tryPromise({
                    try: () => client.auth.signInWithPassword(credentials),
                    catch: (cause) => cause,
                }),
                (cause) =>
                    cause instanceof Error && cause.message === "Provider connection failed."
                        ? Effect.fail(new AuthUnavailable({ operation: "password-login" }))
                        : Effect.die(cause),
            );
            if (!error) {
                return;
            }
            if (error.code && accountRejectionCodes.has(error.code)) {
                return yield* new InvalidCredentials();
            }
            return yield* new AuthUnavailable({ operation: "password-login" });
        }),
        updatePassword: (password) => Effect.gen(function* () {
            yield* requireSession();
            const { error } = yield* Effect.tryPromise({
                try: () => client.auth.updateUser({ password }),
                catch: () => new AuthUnavailable({ operation: "password-change" }),
            });
            if (!error) {
                return;
            }
            if (error.status === 401 || error.code === "bad_jwt") {
                return yield* new SessionExpired();
            }
            if (error.code === "weak_password" || error.code === "same_password") {
                return yield* new WeakPassword();
            }
            if (error.code && reauthenticationCodes.has(error.code)) {
                return yield* new ReauthenticationRequired();
            }
            return yield* new AuthUnavailable({ operation: "password-change" });
        }),
        signOut: () => Effect.gen(function* () {
            const { error } = yield* Effect.promise(() =>
                client.auth.signOut({ scope: "local" }),
            );
            if (error) {
                return yield* new AuthUnavailable({ operation: "logout" });
            }
        }),
        sendMagicLink: (email) => Effect.gen(function* () {
            const { error } = yield* Effect.promise(() => client.auth.signInWithOtp({
                email,
                options: {
                    emailRedirectTo: config.webOrigin + "/auth/confirm",
                    shouldCreateUser: true,
                },
            }));
            if (error) {
                return yield* new AuthUnavailable({ operation: "magic-link" });
            }
        }),
        confirmEmail: (proof) => Effect.gen(function* () {
            const { error } = yield* Effect.promise(() =>
                proof.kind === "code"
                    ? client.auth.exchangeCodeForSession(
                        proof.value,
                        proof.flowId ? { flowId: proof.flowId } : undefined,
                    )
                    : client.auth.verifyOtp({ token_hash: proof.value, type: "email" }),
            );
            if (!error) {
                return;
            }
            if ([400, 401, 403, 422].includes(error.status ?? 0)) {
                return yield* new InvalidEmailProof();
            }
            return yield* new AuthUnavailable({ operation: "confirm" });
        }),
    };
}

export function authFailureToError(
    failure: AuthFailure,
    unauthenticatedMessage = "Sign in to save a draft.",
): Error {
    switch (failure._tag) {
        case "Unauthenticated":
            return new HttpError(401, unauthenticatedMessage);
        case "InvalidCredentials":
            return new HttpError(401, "Email or password is incorrect.");
        case "SessionExpired":
            return new HttpError(
                401,
                "Your session is no longer valid. Sign in again before changing your password.",
            );
        case "WeakPassword":
            return new HttpError(
                422,
                "Choose a different password that meets the account requirements.",
            );
        case "ReauthenticationRequired":
            return new HttpError(
                403,
                "Sign out, then sign in again with a fresh magic link. "
                    + "Complete any additional verification if prompted.",
            );
        case "InvalidEmailProof":
            return new HttpError(401, "That sign-in link is invalid or expired.");
        case "InvalidSellerData":
            return new Error("Invalid seller data.");
        case "AuthUnavailable":
            return new HttpError(503, unavailableMessages[failure.operation]);
        default: {
            const exhaustive: never = failure;
            return exhaustive;
        }
    }
}

export function runAuth<A>(
    req: Request,
    res: Response,
    config: ApiConfig,
    program: Effect.Effect<A, AuthFailure, Auth>,
    unauthenticatedMessage?: string,
): Promise<A> {
    const auth = makeAuth(requestClient(req, res, config), config);
    return Effect.runPromise(Effect.mapError(
        Effect.provideService(program, Auth, auth),
        (failure) => authFailureToError(failure, unauthenticatedMessage),
    ));
}
