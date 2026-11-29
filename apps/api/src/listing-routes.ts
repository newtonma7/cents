import { Effect } from "effect";
import { Router } from "express";
import { createDraftSchema, draftFormSchema, draftIdSchema, invalidFieldsMessage, saveDraftSchema } from "@cents/contracts";
import { Auth, runAuth, type AuthSession } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./errors.js";
import { Listings, makeListings, type ListingFailure } from "./listings.js";

const sessionProgram = Effect.gen(function* () {
  const auth = yield* Auth;
  return yield* auth.requireSession();
});

async function runListing<A>(
  session: AuthSession,
  program: Effect.Effect<A, ListingFailure, Listings>,
): Promise<A> {
  const provided = Effect.provideService(program, Listings, makeListings(session));
  return Effect.runPromise(Effect.mapError(provided, (failure) => {
    switch (failure._tag) {
      case "ListingReadUnavailable":
        return new HttpError(503, failure.operation === "collection"
          ? "Could not load canonical listings."
          : "Could not load this draft.");
      case "InvalidListingData":
        return new Error("Invalid listing data.");
      default: {
        const exhaustive: never = failure;
        return exhaustive;
      }
    }
  }));
}

export function listingRoutes(config: ApiConfig) {
  const router = Router();
  router.get("/", async (req, res) => {
    const session = await runAuth(req, res, config, sessionProgram);
    const listings = await runListing(session, Effect.gen(function* () {
      const service = yield* Listings;
      return yield* service.list();
    }));
    res.json({ listings });
  });
  router.get("/:id", async (req, res) => {
    const session = await runAuth(req, res, config, sessionProgram);
    const snapshot = await runListing(session, Effect.gen(function* () {
      const service = yield* Listings;
      return yield* service.get(req.params.id);
    }));
    if (!snapshot) { res.status(404).json({ kind: "missing" }); return; }
    res.json({ kind: "loaded", snapshot });
  });
  router.post("/", async (req, res) => {
    const session = await runAuth(req, res, config, sessionProgram);
    const command = createDraftSchema.safeParse(req.body);
    if (!command.success) throw new HttpError(422, invalidFieldsMessage);
    const fields = draftFormSchema.safeParse(command.data.fields);
    if (!fields.success) throw new HttpError(422, invalidFieldsMessage);
    const result = await runListing(session, Effect.gen(function* () {
      const service = yield* Listings;
      return yield* service.create({ id: command.data.id, fields: fields.data });
    }));
    res.status(result.kind === "created" ? 201 : result.kind === "conflict" ? 409 : 503).json(result);
  });
  router.put("/:id", async (req, res) => {
    const session = await runAuth(req, res, config, sessionProgram);
    const id = draftIdSchema.safeParse(req.params.id);
    if (!id.success) { res.status(404).json({ kind: "missing" }); return; }
    const command = saveDraftSchema.safeParse(req.body);
    if (!command.success) throw new HttpError(422, invalidFieldsMessage);
    const fields = draftFormSchema.safeParse(command.data.fields);
    if (!fields.success) throw new HttpError(422, invalidFieldsMessage);
    const result = await runListing(session, Effect.gen(function* () {
      const service = yield* Listings;
      return yield* service.save({ id: id.data, fields: fields.data });
    }));
    res.status(result.kind === "missing" ? 404 : result.kind === "error" ? 503 : 200).json(result);
  });
  return router;
}
