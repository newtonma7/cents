import { z } from "zod";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const draftIdSchema = z.string().regex(uuidPattern).brand<"DraftId">();
export const photoIdSchema = z.string().regex(uuidPattern).brand<"PhotoId">();
export type PhotoId = z.infer<typeof photoIdSchema>;
export const revisionSchema = z.number().int().positive().max(2147483647);

export const photoMimeTypeSchema = z.enum(["image/jpeg", "image/png", "image/webp"]);
export type PhotoMimeType = z.infer<typeof photoMimeTypeSchema>;
export const photoMimeTypes = photoMimeTypeSchema.options;
export const maxPhotosPerListing = 10;
export const depopMaxPhotos = 8;
export const maxPhotoBytes = 10 * 1024 * 1024;
export const photoExtensions = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
} satisfies Record<PhotoMimeType, string>;

export const listingPhotoSchema = z.strictObject({
    id: photoIdSchema,
    mimeType: photoMimeTypeSchema,
    byteSize: z.number().int().min(1).max(maxPhotoBytes),
    position: z.number().int().min(0).max(maxPhotosPerListing - 1),
    url: z.url({ protocol: /^https?$/ }),
});
export type ListingPhoto = z.infer<typeof listingPhotoSchema>;

const garmentTypeSchema = z.enum([
    "top",
    "shirt",
    "knitwear",
    "outerwear",
    "trousers",
    "shorts",
    "skirt",
    "dress",
    "jumpsuit",
    "other_apparel",
]);
const sizeSystemSchema = z.enum([
    "US", "UK", "EU", "International", "One size",
]);
const sizeLabelSchema = z.enum(["XS", "S", "M", "L", "XL"]);
const conditionSchema = z.enum(["New", "Good", "Fair"]);
const packageSizeSchema = z.enum(["xxs", "xs", "s", "m", "l", "xl"]);

export const garmentTypes = garmentTypeSchema.options;
export const sizeSystems = sizeSystemSchema.options;
export const sizeLabels = sizeLabelSchema.options;
export const conditions = conditionSchema.options;
export const packageSizes = packageSizeSchema.options;

export const garmentTypeLabels = {
    top: "Top",
    shirt: "Shirt",
    knitwear: "Knitwear",
    outerwear: "Outerwear",
    trousers: "Trousers",
    shorts: "Shorts",
    skirt: "Skirt",
    dress: "Dress",
    jumpsuit: "Jumpsuit",
    other_apparel: "Other apparel",
} satisfies Record<z.infer<typeof garmentTypeSchema>, string>;

export const packageSizeLabels = {
    xxs: "Extra extra small (under 4 oz)",
    xs: "Extra small (under 8 oz)",
    s: "Small (under 12 oz)",
    m: "Medium (under 1 lb)",
    l: "Large (under 2 lb)",
    xl: "Extra large (under 10 lb)",
} satisfies Record<z.infer<typeof packageSizeSchema>, string>;

function requiredText(max: number) {
    return z.string().refine(
        (value) => value.trim() !== "" && [...value].length <= max,
    );
}

const priceCentsSchema = z.number().int().min(0).max(2147483647);

export const publishableDraftFieldsSchema = z.object({
    title: requiredText(160),
    description: requiredText(5000),
    garment_type: garmentTypeSchema,
    size_system: sizeSystemSchema,
    size_label: sizeLabelSchema,
    condition: conditionSchema,
    brand: requiredText(160),
    price_usd_cents: priceCentsSchema,
    package_size: packageSizeSchema.nullable(),
});
export type PublishableDraftFields = z.infer<typeof publishableDraftFieldsSchema>;

export const draftFieldsSchema = z.object({
    title: requiredText(160).nullable(),
    description: requiredText(5000).nullable(),
    garment_type: garmentTypeSchema.nullable(),
    size_system: sizeSystemSchema.nullable(),
    size_label: sizeLabelSchema.nullable(),
    condition: conditionSchema.nullable(),
    brand: requiredText(160).nullable(),
    price_usd_cents: priceCentsSchema.nullable(),
    package_size: packageSizeSchema.nullable(),
});
export type DraftFields = z.infer<typeof draftFieldsSchema>;

export const draftInputSchema = z.strictObject({
    title: z.string(),
    description: z.string(),
    garment_type: z.string(),
    size_system: z.string(),
    size_label: z.string(),
    condition: z.string(),
    brand: z.string(),
    price_usd: z.string(),
    package_size: z.string().optional(),
});
export type DraftInput = z.infer<typeof draftInputSchema>;
export const draftInputFieldNames = draftInputSchema.keyof().options;

const usdPriceSchema = z.union([
    z.null(),
    z.string()
        .regex(/^\d{1,8}(?:\.\d{1,2})?$/)
        .transform((value) => {
            const [dollars, fraction = ""] = value.split(".");
            const cents = BigInt(dollars) * BigInt(100)
                + BigInt(fraction.padEnd(2, "0"));
            return Number(cents);
        })
        .pipe(priceCentsSchema),
]);

export const draftFormSchema = z.preprocess((input) => {
    if (typeof input !== "object" || input === null) {
        return input;
    }
    return Object.fromEntries(
        Object.entries(input).map(([key, value]) => [
            key,
            typeof value === "string" ? value.trim() || null : value,
        ]),
    );
}, draftFieldsSchema.omit({ price_usd_cents: true }).extend({
    price_usd: usdPriceSchema,
    package_size: draftFieldsSchema.shape.package_size.default(null),
})).transform(({ price_usd, ...fields }): DraftFields => ({
    ...fields,
    price_usd_cents: price_usd,
}));

export const draftSnapshotSchema = z.strictObject({
    id: draftIdSchema,
    fields: draftFieldsSchema.strict(),
    revision: revisionSchema,
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true }),
});
export type DraftSnapshot = z.infer<typeof draftSnapshotSchema>;

export const mutationResultSchema = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("created") }),
    z.strictObject({ kind: z.literal("saved"), snapshot: draftSnapshotSchema }),
    z.strictObject({ kind: z.literal("conflict") }),
    z.strictObject({ kind: z.literal("missing") }),
    z.strictObject({ kind: z.literal("error"), message: z.string() }),
]);
export type DraftMutationResult = z.infer<typeof mutationResultSchema>;
export type SaveDraftResult = Exclude<
    DraftMutationResult,
    { kind: "created" | "conflict" }
>;

export function draftInput(
    { price_usd_cents: cents, package_size, ...fields }: DraftFields,
): Required<DraftInput> {
    return {
        title: fields.title ?? "",
        description: fields.description ?? "",
        garment_type: fields.garment_type ?? "",
        size_system: fields.size_system ?? "",
        size_label: fields.size_label ?? "",
        condition: fields.condition ?? "",
        brand: fields.brand ?? "",
        price_usd: cents === null
            ? ""
            : `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`,
        package_size: package_size ?? "",
    };
}

export const emptyDraftInput = {
    title: "",
    description: "",
    garment_type: "",
    size_system: "",
    size_label: "",
    condition: "",
    brand: "",
    price_usd: "",
    package_size: "",
} satisfies Required<DraftInput>;

const draftFieldNames = draftFieldsSchema.keyof().options;

export function sameDraftFields(left: DraftFields, right: DraftFields): boolean {
    return draftFieldNames.every((key) => left[key] === right[key]);
}
