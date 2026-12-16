import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import {
    createDraftSchema,
    createPhotoUploadSchema,
    draftFormSchema,
    draftIdSchema,
    extensionHeartbeatRequestSchema,
    extensionPairRequestSchema,
    invalidFieldsMessage,
    magicLinkSchema,
    passwordChangeSchema,
    passwordLoginSchema,
    photoIdSchema,
    reorderPhotosSchema,
    saveDraftSchema,
} from "@cents/contracts";
import { Auth, runAuth, type AuthFailure, type AuthSession, type EmailProof } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./errors.js";
import {
    ListingPhotos,
    Listings,
    makeListingPhotos,
    makeListings,
    type ListingFailure,
    type ListingPhotoFailure,
} from "./listings.js";
import {
    makePairedBrowsers,
    PairedBrowsers,
    type PairedBrowserFailure,
} from "./paired-browsers.js";
import { makePhotoStorage, PhotoStorage } from "./photo-storage.js";

function runListing<A>(
    config: ApiConfig,
    session: AuthSession,
    run: (service: Listings["Service"]) => Effect.Effect<A, ListingFailure>,
): Promise<A> {
    const program = Effect.gen(function* () {
        return yield* run(yield* Listings);
    });
    const photoStorage = config.r2 ? makePhotoStorage(config.r2) : undefined;
    const provided = Effect.provideService(
        program,
        Listings,
        makeListings({ ...session, photoStorage }),
    );
    return Effect.runPromise(Effect.mapError(provided, (failure) => {
        switch (failure._tag) {
            case "ListingReadUnavailable":
                return new HttpError(
                    503,
                    failure.operation === "collection"
                        ? "Could not load canonical listings."
                        : "Could not load this draft.",
                );
            case "InvalidListingData":
                return new Error("Invalid listing data.");
            default: {
                const exhaustive: never = failure;
                return exhaustive;
            }
        }
    }));
}

function runListingPhoto<A>(
    config: ApiConfig,
    session: AuthSession,
    run: (service: ListingPhotos["Service"]) => Effect.Effect<A, ListingPhotoFailure, PhotoStorage>,
): Promise<A> {
    if (!config.r2) {
        return Promise.reject(new HttpError(503, "Photo storage is not configured."));
    }
    const r2 = config.r2;
    const program = Effect.gen(function* () {
        return yield* run(yield* ListingPhotos);
    });
    const provided = program.pipe(
        Effect.provideService(ListingPhotos, makeListingPhotos(session)),
        Effect.provideService(PhotoStorage, makePhotoStorage(r2)),
    );
    return Effect.runPromise(Effect.mapError(provided, (failure) => {
        switch (failure._tag) {
            case "PhotoNotFound":
                return new HttpError(404, "Photo or draft was not found.");
            case "PhotoLimitReached":
                return new HttpError(409, "A listing can have at most 10 photos.");
            case "PhotoUploadMissing":
                return new HttpError(409, "Photo upload was not found in storage.");
            case "PhotoUploadMismatch":
                return new HttpError(422, "Uploaded photo did not match the declared file.");
            case "InvalidPhotoOrder":
                return new HttpError(422, "Photo order must include every photo exactly once.");
            case "PhotoStoreUnavailable":
            case "PhotoStorageUnavailable":
                return new HttpError(503, "Photo storage is temporarily unavailable.");
            case "InvalidPhotoData":
                return new Error("Invalid listing photo data.");
            default: {
                const exhaustive: never = failure;
                return exhaustive;
            }
        }
    }));
}

function runPairedBrowser<A>(
    config: ApiConfig,
    run: (service: PairedBrowsers["Service"]) => Effect.Effect<A, PairedBrowserFailure>,
): Promise<A> {
    const program = Effect.gen(function* () {
        return yield* run(yield* PairedBrowsers);
    });
    const provided = Effect.provideService(program, PairedBrowsers, makePairedBrowsers(config));
    return Effect.runPromise(Effect.mapError(provided, (failure) => {
        switch (failure._tag) {
            case "InvalidPairingCode":
                return new HttpError(401, "Pairing code is invalid or expired.");
            case "InvalidBrowserToken":
                return new HttpError(401, "Paired browser token is invalid or revoked.");
            case "PairedBrowserStoreUnavailable":
                return new HttpError(503, "Paired browser service is temporarily unavailable.");
            case "InvalidPairedBrowserData":
                return new Error("Invalid paired browser data.");
            default: {
                const exhaustive: never = failure;
                return exhaustive;
            }
        }
    }));
}

const pairRateWindowMs = 5 * 60 * 1000;
const pairRateLimit = 10;

export function createApp(config: ApiConfig) {
    const app = express();
    const pairAttempts = new Map<string, number[]>();
    const callAuth = <A>(
        req: Request,
        res: Response,
        run: (auth: Auth["Service"]) => Effect.Effect<A, AuthFailure>,
        unauthenticatedMessage?: string,
    ) => {
        return runAuth(
            req,
            res,
            config,
            Effect.gen(function* () {
                return yield* run(yield* Auth);
            }),
            unauthenticatedMessage,
        );
    };
    const withSession = (
        handler: (req: Request, res: Response, session: AuthSession) => Promise<void>,
    ) => async (req: Request, res: Response) => {
        const session = await callAuth(req, res, (auth) => auth.requireSession());
        await handler(req, res, session);
    };

    app.disable("x-powered-by");
    app.get("/healthz", (_req, res) => {
        res.json({ ok: true });
    });
    app.use((_req, res, next) => {
        res.set({
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
        });
        next();
    });
    app.use((req, _res, next) => {
        if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
            next();
            return;
        }
        if (!req.path.startsWith("/api/extension/") && req.get("origin") !== config.webOrigin) {
            throw new HttpError(403, "Request origin is not allowed.");
        }
        if (!req.is("application/json")) {
            throw new HttpError(415, "Use application/json.");
        }
        next();
    });
    app.use(express.json({ limit: "32kb" }));

    app.post("/api/auth/password", async (req, res) => {
        const parsed = passwordLoginSchema.safeParse(req.body);
        if (!parsed.success) {
            throw new HttpError(422, "Enter a valid email address and password.");
        }
        await callAuth(req, res, (auth) => auth.signInWithPassword(parsed.data));
        res.json({ kind: "signed-in" });
    });
    app.put("/api/account/password", async (req, res) => {
        const parsed = passwordChangeSchema.safeParse(req.body);
        if (!parsed.success) {
            throw new HttpError(422, "Enter matching passwords of at least 12 characters.");
        }
        await callAuth(
            req,
            res,
            (auth) => auth.updatePassword(parsed.data.password),
            "Sign in to change your password.",
        );
        res.json({ kind: "password-updated" });
    });
    app.post("/api/auth/logout", async (req, res) => {
        await callAuth(req, res, (auth) => auth.signOut());
        res.status(204).end();
    });
    app.post("/api/auth/magic-link", async (req, res) => {
        const parsed = magicLinkSchema.safeParse(req.body);
        if (!parsed.success) {
            throw new HttpError(422, "Enter a valid email address.");
        }
        await callAuth(req, res, (auth) => auth.sendMagicLink(parsed.data.email));
        res.json({ kind: "sent" });
    });
    app.get("/auth/confirm", async (req, res) => {
        const { token_hash: hash, type, code, sb_flow_id: flowId } = req.query;
        const validFlow = flowId === undefined
            || (typeof flowId === "string" && flowId.length > 0 && flowId.length <= 128);
        const validCode = typeof code === "string"
            && code.length > 0
            && code.length <= 2048
            && validFlow
            && hash === undefined
            && type === undefined;
        const validHash = code === undefined
            && flowId === undefined
            && typeof hash === "string"
            && hash.length > 0
            && hash.length <= 2048
            && type === "email";
        const proof: EmailProof | null = validCode
            ? { kind: "code", value: code, ...(typeof flowId === "string" ? { flowId } : {}) }
            : validHash ? { kind: "hash", value: hash } : null;
        if (proof) {
            const confirmed = await callAuth(req, res, (auth) =>
                Effect.catchTag(
                    Effect.as(auth.confirmEmail(proof), true),
                    "InvalidEmailProof",
                    () => Effect.succeed(false),
                ),
            );
            if (confirmed) {
                res.redirect(303, config.webOrigin + "/listings");
                return;
            }
        }
        const invalidPath = "/?error=That%20sign-in%20link%20is%20invalid%20or%20expired.";
        res.redirect(303, config.webOrigin + invalidPath);
    });
    app.get("/api/session", withSession(async (_req, res, { seller }) => {
        res.json({ seller });
    }));
    app.get("/api/listings", withSession(async (_req, res, session) => {
        const listings = await runListing(config, session, (service) => service.list());
        res.json({ listings });
    }));
    app.get("/api/listings/:id", withSession(async (req, res, session) => {
        const id = String(req.params.id);
        const snapshot = await runListing(config, session, (service) => service.get(id));
        if (!snapshot) {
            res.status(404).json({ kind: "missing" });
            return;
        }
        res.json({ kind: "loaded", snapshot });
    }));
    app.post("/api/listings", withSession(async (req, res, session) => {
        const command = createDraftSchema.safeParse(req.body);
        if (!command.success) {
            throw new HttpError(422, invalidFieldsMessage);
        }
        const fields = draftFormSchema.safeParse(command.data.fields);
        if (!fields.success) {
            throw new HttpError(422, invalidFieldsMessage);
        }
        const result = await runListing(config, session, (service) =>
            service.create({ id: command.data.id, fields: fields.data }),
        );
        const status = result.kind === "created"
            ? 201
            : result.kind === "conflict" ? 409 : 503;
        res.status(status).json(result);
    }));
    app.put("/api/listings/:id", withSession(async (req, res, session) => {
        const id = draftIdSchema.safeParse(req.params.id);
        if (!id.success) {
            res.status(404).json({ kind: "missing" });
            return;
        }
        const command = saveDraftSchema.safeParse(req.body);
        if (!command.success) {
            throw new HttpError(422, invalidFieldsMessage);
        }
        const fields = draftFormSchema.safeParse(command.data.fields);
        if (!fields.success) {
            throw new HttpError(422, invalidFieldsMessage);
        }
        const result = await runListing(config, session, (service) =>
            service.save({ id: id.data, fields: fields.data }),
        );
        const status = result.kind === "missing"
            ? 404
            : result.kind === "error" ? 503 : 200;
        res.status(status).json(result);
    }));
    app.get("/api/listings/:id/photos", withSession(async (req, res, session) => {
        const id = draftIdSchema.safeParse(req.params.id);
        if (!id.success) {
            res.status(404).json({ kind: "missing" });
            return;
        }
        const photos = await runListingPhoto(config, session, (service) => service.list(id.data));
        res.json({ photos });
    }));
    app.post("/api/listings/:id/photos/upload-url", withSession(async (req, res, session) => {
        const id = draftIdSchema.safeParse(req.params.id);
        if (!id.success) {
            res.status(404).json({ kind: "missing" });
            return;
        }
        const parsed = createPhotoUploadSchema.safeParse(req.body);
        if (!parsed.success) {
            throw new HttpError(422, "Choose a JPEG, PNG, or WebP photo up to 10 MB.");
        }
        const upload = await runListingPhoto(config, session, (service) =>
            service.createUpload(id.data, parsed.data),
        );
        res.status(201).json(upload);
    }));
    app.post(
        "/api/listings/:id/photos/:photoId/confirm",
        withSession(async (req, res, session) => {
            const id = draftIdSchema.safeParse(req.params.id);
            const photoId = photoIdSchema.safeParse(req.params.photoId);
            if (!id.success || !photoId.success) {
                res.status(404).json({ kind: "missing" });
                return;
            }
            const photo = await runListingPhoto(config, session, (service) =>
                service.confirmUpload(id.data, photoId.data),
            );
            res.json({ photo });
        }),
    );
    app.put("/api/listings/:id/photos/order", withSession(async (req, res, session) => {
        const id = draftIdSchema.safeParse(req.params.id);
        if (!id.success) {
            res.status(404).json({ kind: "missing" });
            return;
        }
        const parsed = reorderPhotosSchema.safeParse(req.body);
        if (!parsed.success) {
            throw new HttpError(422, "Photo order must include every photo exactly once.");
        }
        const photos = await runListingPhoto(config, session, (service) =>
            service.reorder(id.data, parsed.data.photoIds),
        );
        res.json({ photos });
    }));
    app.delete(
        "/api/listings/:id/photos/:photoId",
        withSession(async (req, res, session) => {
            const id = draftIdSchema.safeParse(req.params.id);
            const photoId = photoIdSchema.safeParse(req.params.photoId);
            if (!id.success || !photoId.success) {
                res.status(404).json({ kind: "missing" });
                return;
            }
            await runListingPhoto(config, session, (service) =>
                service.remove(id.data, photoId.data),
            );
            res.status(204).end();
        }),
    );
    app.get("/api/browser", withSession(async (_req, res, session) => {
        const browser = await runPairedBrowser(config, (service) => service.getActive(session));
        res.json({ browser });
    }));
    app.post("/api/browser/pairing-code", withSession(async (_req, res, session) => {
        const result = await runPairedBrowser(
            config,
            (service) => service.createPairingCode(session),
        );
        res.status(201).json(result);
    }));
    app.delete("/api/browser", withSession(async (_req, res, session) => {
        await runPairedBrowser(config, (service) => service.revokeActive(session));
        res.status(204).end();
    }));
    app.post("/api/extension/pair", async (req, res) => {
        const ip = req.ip ?? req.socket.remoteAddress ?? "unknown";
        const now = Date.now();
        const recent = (pairAttempts.get(ip) ?? []).filter((ts) => now - ts < pairRateWindowMs);
        if (recent.length >= pairRateLimit) {
            pairAttempts.set(ip, recent);
            throw new HttpError(429, "Too many pairing attempts. Try again in a few minutes.");
        }
        recent.push(now);
        if (pairAttempts.size > 1000 && !pairAttempts.has(ip)) {
            const oldest = pairAttempts.keys().next().value;
            if (oldest !== undefined) {
                pairAttempts.delete(oldest);
            }
        }
        pairAttempts.set(ip, recent);
        const parsed = extensionPairRequestSchema.safeParse(req.body);
        if (!parsed.success) {
            throw new HttpError(422, "Enter a valid pairing code and browser details.");
        }
        const result = await runPairedBrowser(
            config,
            (service) => service.exchangePairingCode(parsed.data),
        );
        res.status(201).json(result);
    });
    app.post("/api/extension/heartbeat", async (req, res) => {
        const authorization = req.get("authorization") ?? "";
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
        if (!token) {
            throw new HttpError(401, "Paired browser token is invalid or revoked.");
        }
        const parsed = extensionHeartbeatRequestSchema.safeParse(req.body);
        if (!parsed.success) {
            throw new HttpError(422, "Invalid extension heartbeat payload.");
        }
        const result = await runPairedBrowser(
            config,
            (service) => service.recordHeartbeat(token, parsed.data.extensionVersion),
        );
        res.json(result);
    });
    app.use((_req, _res, next) => next(new HttpError(404, "Not found.")));

    const handleError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
        if (error instanceof HttpError) {
            res.status(error.status).json({ kind: "error", message: error.message });
            return;
        }
        if (error instanceof SyntaxError && "body" in error) {
            res.status(400).json({ kind: "error", message: "Malformed JSON." });
            return;
        }
        if (
            typeof error === "object"
            && error !== null
            && "type" in error
            && error.type === "entity.too.large"
        ) {
            res.status(413).json({ kind: "error", message: "Request body is too large." });
            return;
        }
        const requestId = randomUUID();
        res.setHeader("X-Request-Id", requestId);
        console.error(JSON.stringify({
            event: "api.unexpected_error",
            requestId,
            errorCategory: "unexpected_error",
        }));
        res.status(500).json({
            kind: "error",
            message: "We could not complete this request. Try again.",
        });
    };
    app.use(handleError);
    return app;
}
