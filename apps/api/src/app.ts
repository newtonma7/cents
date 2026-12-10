import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import {
    magicLinkSchema,
    passwordChangeSchema,
    passwordLoginSchema,
} from "@cents/contracts";
import { Auth, runAuth, type AuthFailure, type EmailProof } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./errors.js";
import { listingRoutes } from "./listing-routes.js";

export function createApp(config: ApiConfig) {
    const app = express();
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
        if (req.get("origin") !== config.webOrigin) {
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
    app.get("/api/session", async (req, res) => {
        const { seller } = await callAuth(req, res, (auth) => auth.requireSession());
        res.json({ seller });
    });
    app.use("/api/listings", listingRoutes(config));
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
