import { randomUUID } from "node:crypto";
import { Context, Data, Effect, Option } from "effect";
import { z } from "zod";
import type { SessionClient } from "./auth.js";
import type { Seller } from "@cents/contracts";
import {
    draftFieldsSchema,
    draftIdSchema,
    maxPhotoBytes,
    maxPhotosPerListing,
    photoExtensions,
    photoIdSchema,
    photoMimeTypeSchema,
    revisionSchema,
    sameDraftFields,
    type CreatePhotoUpload,
    type DraftFields,
    type DraftMutationResult,
    type DraftSnapshot,
    type DraftSummary,
    type ListingPhoto,
    type PhotoId,
    type PhotoUpload,
    type SaveDraftResult,
} from "@cents/contracts";
import { PhotoStorage, type PhotoStorageUnavailable } from "./photo-storage.js";

const dashboardColumns = "id, seller_id, title, description, garment_type, size_system, "
    + "size_label, price_usd_cents";
const fieldColumns = Object.keys(draftFieldsSchema.shape).join(", ");
const snapshotColumns = `id, seller_id, ${fieldColumns}, revision, created_at, updated_at`;
const listingOwnerSchema = z.object({ id: draftIdSchema, seller_id: z.string().uuid() });
const dashboardSchema = listingOwnerSchema.extend(draftFieldsSchema.pick({
    title: true,
    description: true,
    garment_type: true,
    size_system: true,
    size_label: true,
    price_usd_cents: true,
}).shape);
const coverPhotoRowSchema = z.object({
    listing_id: draftIdSchema,
    storage_key: z.string().min(1),
});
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

export function makeListings(
    { client: supabase, seller, photoStorage }: ListingSession & {
        photoStorage?: PhotoStorage["Service"];
    },
): Listings["Service"] {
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
            const rows = data.flatMap((row: unknown) => {
                const listing = dashboardSchema.safeParse(row);
                if (!listing.success || listing.data.seller_id !== sellerId) {
                    return [];
                }
                const {
                    id,
                    title,
                    description,
                    garment_type,
                    size_system,
                    size_label,
                    price_usd_cents,
                } = listing.data;
                return [{
                    id,
                    title,
                    description,
                    garment_type,
                    size_system,
                    size_label,
                    price_usd_cents,
                }];
            });
            const coverUrls = new Map<string, string>();
            if (photoStorage && rows.length > 0) {
                const { data: covers, error: coverError } = yield* Effect.promise(() =>
                    supabase.from("listing_photos")
                        .select("listing_id, storage_key")
                        .eq("seller_id", sellerId)
                        .eq("status", "ready")
                        .eq("position", 0),
                );
                if (!coverError && Array.isArray(covers)) {
                    const listingIds = new Set(rows.map((row) => row.id));
                    for (const raw of covers) {
                        const cover = coverPhotoRowSchema.safeParse(raw);
                        if (!cover.success || !listingIds.has(cover.data.listing_id)) {
                            continue;
                        }
                        const signed = yield* Effect.option(
                            photoStorage.signRead(cover.data.storage_key),
                        );
                        if (Option.isSome(signed)) {
                            coverUrls.set(cover.data.listing_id, signed.value);
                        }
                    }
                }
            }
            return rows.map((row) => ({
                ...row,
                coverPhotoUrl: coverUrls.get(row.id) ?? null,
            }));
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

const photoColumns = "id, listing_id, seller_id, storage_key, mime_type, byte_size, status, "
    + "position";
const pendingTtlMs = 60 * 60 * 1000;

const photoRowSchema = z.object({
    id: photoIdSchema,
    listing_id: draftIdSchema,
    seller_id: z.string().uuid(),
    storage_key: z.string().min(1),
    mime_type: photoMimeTypeSchema,
    byte_size: z.number().int().min(1).max(maxPhotoBytes),
    status: z.enum(["pending", "ready"]),
    position: z.number().int().min(0).max(maxPhotosPerListing - 1).nullable(),
});
type PhotoRow = z.infer<typeof photoRowSchema>;

export class PhotoNotFound extends Data.TaggedError("PhotoNotFound")<object> {}
export class PhotoLimitReached extends Data.TaggedError("PhotoLimitReached")<object> {}
export class PhotoUploadMissing extends Data.TaggedError("PhotoUploadMissing")<object> {}
export class PhotoUploadMismatch extends Data.TaggedError("PhotoUploadMismatch")<object> {}
export class InvalidPhotoOrder extends Data.TaggedError("InvalidPhotoOrder")<object> {}
export class PhotoStoreUnavailable extends Data.TaggedError("PhotoStoreUnavailable")<object> {}
export class InvalidPhotoData extends Data.TaggedError("InvalidPhotoData")<object> {}

export type ListingPhotoFailure =
    | PhotoNotFound
    | PhotoLimitReached
    | PhotoUploadMissing
    | PhotoUploadMismatch
    | InvalidPhotoOrder
    | PhotoStoreUnavailable
    | InvalidPhotoData
    | PhotoStorageUnavailable;

export class ListingPhotos extends Context.Service<ListingPhotos, {
    readonly list: (
        listingId: DraftSnapshot["id"],
    ) => Effect.Effect<Array<ListingPhoto>, ListingPhotoFailure, PhotoStorage>;
    readonly createUpload: (
        listingId: DraftSnapshot["id"],
        input: CreatePhotoUpload,
    ) => Effect.Effect<PhotoUpload, ListingPhotoFailure, PhotoStorage>;
    readonly confirmUpload: (
        listingId: DraftSnapshot["id"],
        photoId: PhotoId,
    ) => Effect.Effect<ListingPhoto, ListingPhotoFailure, PhotoStorage>;
    readonly reorder: (
        listingId: DraftSnapshot["id"],
        photoIds: ReadonlyArray<PhotoId>,
    ) => Effect.Effect<Array<ListingPhoto>, ListingPhotoFailure, PhotoStorage>;
    readonly remove: (
        listingId: DraftSnapshot["id"],
        photoId: PhotoId,
    ) => Effect.Effect<void, ListingPhotoFailure, PhotoStorage>;
}>()("@cents/api/listings/ListingPhotos") {}

function parsePhotoRow(data: unknown): Effect.Effect<PhotoRow, InvalidPhotoData> {
    return Effect.try({
        try: () => photoRowSchema.parse(data),
        catch: () => new InvalidPhotoData(),
    });
}

function toListingPhoto(
    row: PhotoRow,
): Effect.Effect<ListingPhoto, InvalidPhotoData | PhotoStorageUnavailable, PhotoStorage> {
    return Effect.gen(function* () {
        if (row.status !== "ready" || row.position === null) {
            return yield* new InvalidPhotoData();
        }
        const storage = yield* PhotoStorage;
        const url = yield* storage.signRead(row.storage_key);
        return {
            id: row.id,
            mimeType: row.mime_type,
            byteSize: row.byte_size,
            position: row.position,
            url,
        };
    });
}

export function makeListingPhotos(
    { client: supabase, seller }: ListingSession,
): ListingPhotos["Service"] {
    const sellerId = seller.id;
    const ensureListing = (
        listingId: DraftSnapshot["id"],
    ): Effect.Effect<void, PhotoNotFound | PhotoStoreUnavailable> => Effect.gen(function* () {
        const { data, error } = yield* Effect.promise(() =>
            supabase.from("canonical_listings")
                .select("id")
                .eq("id", listingId)
                .eq("seller_id", sellerId)
                .maybeSingle(),
        );
        if (error) {
            return yield* new PhotoStoreUnavailable();
        }
        if (data === null) {
            return yield* new PhotoNotFound();
        }
    });

    const pruneStalePending = (
        listingId: DraftSnapshot["id"],
    ): Effect.Effect<void, never, PhotoStorage> => Effect.gen(function* () {
        const cutoff = new Date(Date.now() - pendingTtlMs).toISOString();
        const { data, error } = yield* Effect.promise(() =>
            supabase.from("listing_photos")
                .select("id, storage_key")
                .eq("listing_id", listingId)
                .eq("seller_id", sellerId)
                .eq("status", "pending")
                .lt("created_at", cutoff),
        );
        if (error || !Array.isArray(data) || data.length === 0) {
            return;
        }
        const storage = yield* PhotoStorage;
        for (const item of data) {
            if (typeof item?.id !== "string" || typeof item?.storage_key !== "string") {
                continue;
            }
            yield* Effect.ignore(storage.deleteObject(item.storage_key));
            yield* Effect.promise(() =>
                supabase.from("listing_photos")
                    .delete()
                    .eq("id", item.id)
                    .eq("seller_id", sellerId),
            );
        }
    });

    return {
        list: (listingId) => Effect.gen(function* () {
            yield* ensureListing(listingId);
            const { data, error } = yield* Effect.promise(() =>
                supabase.from("listing_photos")
                    .select(photoColumns)
                    .eq("listing_id", listingId)
                    .eq("seller_id", sellerId)
                    .eq("status", "ready")
                    .order("position", { ascending: true }),
            );
            if (error) {
                return yield* new PhotoStoreUnavailable();
            }
            if (!Array.isArray(data)) {
                return yield* new InvalidPhotoData();
            }
            const rows = yield* Effect.forEach(data, parsePhotoRow);
            return yield* Effect.forEach(rows, toListingPhoto);
        }),
        createUpload: (listingId, input) => Effect.gen(function* () {
            yield* ensureListing(listingId);
            yield* pruneStalePending(listingId);
            const { data: readyRows, error: countError } = yield* Effect.promise(() =>
                supabase.from("listing_photos")
                    .select("id")
                    .eq("listing_id", listingId)
                    .eq("seller_id", sellerId)
                    .eq("status", "ready"),
            );
            if (countError) {
                return yield* new PhotoStoreUnavailable();
            }
            if (!Array.isArray(readyRows)) {
                return yield* new InvalidPhotoData();
            }
            if (readyRows.length >= maxPhotosPerListing) {
                return yield* new PhotoLimitReached();
            }
            const photoId = photoIdSchema.parse(randomUUID());
            const ext = photoExtensions[input.mimeType];
            const storageKey = `sellers/${sellerId}/listings/${listingId}/${photoId}.${ext}`;
            const { error: insertError } = yield* Effect.promise(() =>
                supabase.from("listing_photos").insert({
                    id: photoId,
                    listing_id: listingId,
                    storage_key: storageKey,
                    mime_type: input.mimeType,
                    byte_size: input.byteSize,
                }),
            );
            if (insertError) {
                return yield* new PhotoStoreUnavailable();
            }
            const storage = yield* PhotoStorage;
            const signed = yield* storage.signUpload(storageKey, input.mimeType, input.byteSize);
            return { photoId, uploadUrl: signed.url, expiresAt: signed.expiresAt };
        }),
        confirmUpload: (listingId, photoId) => Effect.gen(function* () {
            const { data, error } = yield* Effect.promise(() =>
                supabase.from("listing_photos")
                    .select(photoColumns)
                    .eq("id", photoId)
                    .eq("listing_id", listingId)
                    .eq("seller_id", sellerId)
                    .maybeSingle(),
            );
            if (error) {
                return yield* new PhotoStoreUnavailable();
            }
            if (data === null) {
                return yield* new PhotoNotFound();
            }
            const existing = yield* parsePhotoRow(data);
            if (existing.status === "ready") {
                return yield* toListingPhoto(existing);
            }
            const storage = yield* PhotoStorage;
            const head = yield* storage.headObject(existing.storage_key);
            if (!head) {
                return yield* new PhotoUploadMissing();
            }
            if (head.byteSize !== existing.byte_size || head.mimeType !== existing.mime_type) {
                return yield* new PhotoUploadMismatch();
            }
            const { data: confirmed, error: rpcError } = yield* Effect.promise(() =>
                supabase.rpc("confirm_listing_photo", {
                    p_listing_id: listingId,
                    p_photo_id: photoId,
                }),
            );
            if (rpcError) {
                if (rpcError.code === "22023") {
                    return yield* new PhotoLimitReached();
                }
                return yield* new PhotoStoreUnavailable();
            }
            if (confirmed === null) {
                return yield* new PhotoNotFound();
            }
            return yield* toListingPhoto(yield* parsePhotoRow(confirmed));
        }),
        reorder: (listingId, photoIds) => Effect.gen(function* () {
            yield* ensureListing(listingId);
            const { data, error } = yield* Effect.promise(() =>
                supabase.rpc("reorder_listing_photos", {
                    p_listing_id: listingId,
                    p_photo_ids: [...photoIds],
                }),
            );
            if (error) {
                if (error.code === "22023") {
                    return yield* new InvalidPhotoOrder();
                }
                return yield* new PhotoStoreUnavailable();
            }
            if (!Array.isArray(data)) {
                return yield* new InvalidPhotoData();
            }
            const rows = yield* Effect.forEach(data, parsePhotoRow);
            return yield* Effect.forEach(rows, toListingPhoto);
        }),
        remove: (listingId, photoId) => Effect.gen(function* () {
            const { data: storageKey, error } = yield* Effect.promise(() =>
                supabase.rpc("delete_listing_photo", {
                    p_listing_id: listingId,
                    p_photo_id: photoId,
                }),
            );
            if (error) {
                return yield* new PhotoStoreUnavailable();
            }
            if (typeof storageKey !== "string" || storageKey === "") {
                return yield* new PhotoNotFound();
            }
            const storage = yield* PhotoStorage;
            yield* Effect.ignore(storage.deleteObject(storageKey));
        }),
    };
}
