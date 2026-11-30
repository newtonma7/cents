import { Context, Data, Effect } from "effect";
import { z } from "zod";
import type { SessionClient } from "./auth.js";
import type { Seller } from "@cents/contracts";
import {
    draftFieldsSchema,
    draftIdSchema,
    revisionSchema,
    sameDraftFields,
    type DraftFields,
    type DraftMutationResult,
    type DraftSnapshot,
    type DraftSummary,
    type SaveDraftResult,
} from "@cents/contracts";

const dashboardColumns = "id, seller_id, title, description";
const fieldColumns = Object.keys(draftFieldsSchema.shape).join(", ");
const snapshotColumns = `id, seller_id, ${fieldColumns}, revision, created_at, updated_at`;
const listingOwnerSchema = z.object({ id: draftIdSchema, seller_id: z.string().uuid() });
const dashboardSchema = listingOwnerSchema.extend(draftFieldsSchema.pick({
    title: true,
    description: true,
}).shape);
const snapshotSchema = listingOwnerSchema.extend(draftFieldsSchema.shape).extend({
    revision: revisionSchema,
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
}).transform((row): DraftSnapshot => ({
    id: row.id,
    fields: draftFieldsSchema.parse(row),
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
}));

type ListingSession = { client: SessionClient; seller: Seller };
type ListingInput = { id: DraftSnapshot["id"]; fields: DraftFields };
type ReadOperation = "collection" | "detail";
const saveError = {
    kind: "error",
    message: "We could not save this draft. Try again.",
} satisfies SaveDraftResult;

export class ListingReadUnavailable extends Data.TaggedError("ListingReadUnavailable")<{
    readonly operation: ReadOperation;
}> {}

export class InvalidListingData extends Data.TaggedError("InvalidListingData")<{
    readonly operation: ReadOperation;
}> {}

export type ListingFailure = ListingReadUnavailable | InvalidListingData;

export class Listings extends Context.Service<Listings, {
    readonly list: () => Effect.Effect<Array<DraftSummary>, ListingFailure>;
    readonly get: (id: string) => Effect.Effect<DraftSnapshot | null, ListingFailure>;
    readonly create: (input: ListingInput) => Effect.Effect<DraftMutationResult, ListingFailure>;
    readonly save: (input: ListingInput) => Effect.Effect<SaveDraftResult, ListingFailure>;
}>()("@cents/api/listings/Listings") {}

function parseSnapshot(data: unknown): Effect.Effect<DraftSnapshot, InvalidListingData> {
    return Effect.try({
        try: () => snapshotSchema.parse(data),
        catch: () => new InvalidListingData({ operation: "detail" }),
    });
}

export function makeListings({ client: supabase, seller }: ListingSession): Listings["Service"] {
    const sellerId = seller.id;
    const readSnapshot = (
        id: DraftSnapshot["id"],
    ): Effect.Effect<DraftSnapshot | null, ListingFailure> => Effect.gen(function* () {
        const { data, error } = yield* Effect.promise(() =>
            supabase.from("canonical_listings")
                .select(snapshotColumns)
                .eq("id", id)
                .eq("seller_id", sellerId)
                .maybeSingle(),
        );
        if (error) {
            return yield* new ListingReadUnavailable({ operation: "detail" });
        }
        if (data === null) {
            return null;
        }
        return yield* parseSnapshot(data);
    });

    return {
        list: () => Effect.gen(function* () {
            const { data, error } = yield* Effect.promise(() =>
                supabase.from("canonical_listings")
                    .select(dashboardColumns)
                    .order("created_at", { ascending: false }),
            );
            if (error) {
                return yield* new ListingReadUnavailable({ operation: "collection" });
            }
            if (!Array.isArray(data)) {
                return yield* new InvalidListingData({ operation: "collection" });
            }
            return data.flatMap((row: unknown) => {
                const listing = dashboardSchema.safeParse(row);
                if (!listing.success || listing.data.seller_id !== sellerId) {
                    return [];
                }
                const { id, title, description } = listing.data;
                return [{ id, title, description }];
            });
        }),
        get: (id) => Effect.gen(function* () {
            const parsedId = draftIdSchema.safeParse(id);
            if (!parsedId.success) {
                return null;
            }
            return yield* readSnapshot(parsedId.data);
        }),
        create: (input) => Effect.gen(function* () {
            const { error } = yield* Effect.promise(() =>
                supabase.from("canonical_listings").insert({ id: input.id, ...input.fields }),
            );
            if (!error) {
                return { kind: "created" as const };
            }
            const existing = yield* readSnapshot(input.id);
            if (!existing) {
                return saveError;
            }
            return existing.revision === 1 && sameDraftFields(existing.fields, input.fields)
                ? { kind: "created" as const }
                : { kind: "conflict" as const };
        }),
        save: (input) => Effect.gen(function* () {
            const { data, error } = yield* Effect.promise(() =>
                supabase.from("canonical_listings")
                    .update(input.fields)
                    .eq("id", input.id)
                    .eq("seller_id", sellerId)
                    .select(snapshotColumns)
                    .maybeSingle(),
            );
            if (!error && data !== null) {
                return { kind: "saved" as const, snapshot: yield* parseSnapshot(data) };
            }
            if (!error) {
                return { kind: "missing" as const };
            }
            const current = yield* readSnapshot(input.id);
            if (current && sameDraftFields(current.fields, input.fields)) {
                return { kind: "saved" as const, snapshot: current };
            }
            return saveError;
        }),
    };
}
