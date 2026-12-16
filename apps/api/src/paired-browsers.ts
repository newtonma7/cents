import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Context, Data, Effect } from "effect";
import {
    pairedBrowserSchema,
    type ExtensionHeartbeatResponse,
    type ExtensionPairRequest,
    type ExtensionPairResponse,
    type PairedBrowser,
    type PairingCodeResponse,
} from "@cents/contracts";
import type { AuthSession } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { providerFetch } from "./provider-fetch.js";

const codeAlphabet = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const normalizedCodePattern = /^[2-9A-HJ-NP-TV-Z]{8}$/;
const pairingCodeTtlMs = 5 * 60 * 1000;
const tokenPrefix = "cents_pb_";

export class InvalidPairingCode extends Data.TaggedError("InvalidPairingCode") {}
export class InvalidBrowserToken extends Data.TaggedError("InvalidBrowserToken") {}
export class PairedBrowserStoreUnavailable extends Data.TaggedError(
    "PairedBrowserStoreUnavailable",
) {}
export class InvalidPairedBrowserData extends Data.TaggedError("InvalidPairedBrowserData") {}

export type PairedBrowserFailure =
    | InvalidPairingCode
    | InvalidBrowserToken
    | PairedBrowserStoreUnavailable
    | InvalidPairedBrowserData;

export class PairedBrowsers extends Context.Service<PairedBrowsers, {
    readonly getActive: (
        session: AuthSession,
    ) => Effect.Effect<
        PairedBrowser | null,
        PairedBrowserStoreUnavailable | InvalidPairedBrowserData
    >;
    readonly createPairingCode: (
        session: AuthSession,
    ) => Effect.Effect<PairingCodeResponse, PairedBrowserStoreUnavailable>;
    readonly revokeActive: (
        session: AuthSession,
    ) => Effect.Effect<void, PairedBrowserStoreUnavailable>;
    readonly exchangePairingCode: (
        input: ExtensionPairRequest,
    ) => Effect.Effect<ExtensionPairResponse, PairedBrowserFailure>;
    readonly recordHeartbeat: (
        token: string,
        extensionVersion: string,
    ) => Effect.Effect<ExtensionHeartbeatResponse, PairedBrowserFailure>;
}>()("@cents/api/paired-browsers/PairedBrowsers") {}

function sha256Hex(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

function generatePairingCode(): { formatted: string; normalized: string } {
    let raw = "";
    for (let i = 0; i < 8; i++) {
        raw += codeAlphabet[randomInt(codeAlphabet.length)];
    }
    return { formatted: `${raw.slice(0, 4)}-${raw.slice(4)}`, normalized: raw };
}

function parseBrowserRow(
    row: unknown,
): Effect.Effect<PairedBrowser, InvalidPairedBrowserData> {
    if (!row || typeof row !== "object") {
        return Effect.fail(new InvalidPairedBrowserData());
    }
    const r = row as Record<string, unknown>;
    return Effect.try({
        try: () => pairedBrowserSchema.parse({
            id: r.id,
            label: r.label,
            extensionVersion: r.extension_version,
            pairedAt: r.paired_at,
            lastSeenAt: r.last_seen_at,
        }),
        catch: () => new InvalidPairedBrowserData(),
    });
}

function anonClient(config: ApiConfig) {
    return createClient(config.supabaseUrl, config.supabaseKey, {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
        },
        global: { fetch: providerFetch },
    });
}

export function makePairedBrowsers(config: ApiConfig): PairedBrowsers["Service"] {
    return {
        getActive: (session) => Effect.gen(function* () {
            const { data, error } = yield* Effect.promise(() =>
                session.client
                    .from("paired_browsers")
                    .select("id, label, extension_version, paired_at, last_seen_at")
                    .eq("seller_id", session.seller.id)
                    .is("revoked_at", null)
                    .maybeSingle(),
            );
            if (error) {
                return yield* new PairedBrowserStoreUnavailable();
            }
            if (!data) {
                return null;
            }
            return yield* parseBrowserRow(data);
        }),
        createPairingCode: (session) => Effect.gen(function* () {
            const now = new Date();
            const nowIso = now.toISOString();
            const expiresAt = new Date(now.getTime() + pairingCodeTtlMs).toISOString();
            const { error: invalidateError } = yield* Effect.promise(() =>
                session.client
                    .from("pairing_codes")
                    .update({ consumed_at: nowIso })
                    .eq("seller_id", session.seller.id)
                    .is("consumed_at", null),
            );
            if (invalidateError) {
                return yield* new PairedBrowserStoreUnavailable();
            }
            const { formatted, normalized } = generatePairingCode();
            const { error: insertError } = yield* Effect.promise(() =>
                session.client.from("pairing_codes").insert({
                    id: randomUUID(),
                    code_hash: sha256Hex(normalized),
                    expires_at: expiresAt,
                }),
            );
            if (insertError) {
                return yield* new PairedBrowserStoreUnavailable();
            }
            return { code: formatted, expiresAt };
        }),
        revokeActive: (session) => Effect.gen(function* () {
            const { error } = yield* Effect.promise(() =>
                session.client
                    .from("paired_browsers")
                    .update({ revoked_at: new Date().toISOString() })
                    .eq("seller_id", session.seller.id)
                    .is("revoked_at", null),
            );
            if (error) {
                return yield* new PairedBrowserStoreUnavailable();
            }
        }),
        exchangePairingCode: (input) => Effect.gen(function* () {
            const normalized = input.code.replace(/[\s-]+/g, "").toUpperCase();
            if (!normalizedCodePattern.test(normalized)) {
                return yield* new InvalidPairingCode();
            }
            const token = tokenPrefix + randomBytes(32).toString("base64url");
            const { data, error } = yield* Effect.promise(() =>
                anonClient(config).rpc("exchange_pairing_code", {
                    p_code_hash: sha256Hex(normalized),
                    p_token_hash: sha256Hex(token),
                    p_label: input.label,
                    p_extension_version: input.extensionVersion,
                }),
            );
            if (error) {
                return yield* new PairedBrowserStoreUnavailable();
            }
            const row = Array.isArray(data) ? data[0] : data;
            if (!row) {
                return yield* new InvalidPairingCode();
            }
            const browser = yield* parseBrowserRow(row);
            return { token, browser };
        }),
        recordHeartbeat: (token, extensionVersion) => Effect.gen(function* () {
            if (!token.startsWith(tokenPrefix) || token.length < 20 || token.length > 128) {
                return yield* new InvalidBrowserToken();
            }
            const { data, error } = yield* Effect.promise(() =>
                anonClient(config).rpc("record_browser_heartbeat", {
                    p_token_hash: sha256Hex(token),
                    p_extension_version: extensionVersion,
                }),
            );
            if (error) {
                return yield* new PairedBrowserStoreUnavailable();
            }
            const row = Array.isArray(data) ? data[0] : data;
            if (!row) {
                return yield* new InvalidBrowserToken();
            }
            const browser = yield* parseBrowserRow(row);
            return { browser };
        }),
    };
}
