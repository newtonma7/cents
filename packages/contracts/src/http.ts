import { z } from "zod";
import {
    draftFieldsSchema,
    draftIdSchema,
    draftInputSchema,
    draftSnapshotSchema,
    listingPhotoSchema,
    maxPhotoBytes,
    maxPhotosPerListing,
    photoIdSchema,
    photoMimeTypeSchema,
} from "./draft.js";

export const sellerSchema = z.strictObject({
    id: z.uuid(),
    email: z.email(),
});
export type Seller = z.infer<typeof sellerSchema>;

export const sessionSchema = z.strictObject({
    seller: sellerSchema,
});

export const magicLinkSchema = z.strictObject({
    email: z.email().max(254),
});

export const passwordLoginSchema = z.strictObject({
    email: z.email().max(254),
    password: z.string().min(1).max(1024),
});
export type PasswordLogin = z.infer<typeof passwordLoginSchema>;

const newPassword = z.string().min(12).max(1024);

export const passwordChangeSchema = z.strictObject({
    password: newPassword,
    confirmPassword: newPassword,
}).refine((value) => value.password === value.confirmPassword);
export type PasswordChange = z.infer<typeof passwordChangeSchema>;

export const signedInSchema = z.strictObject({
    kind: z.literal("signed-in"),
});
export const passwordUpdatedSchema = z.strictObject({
    kind: z.literal("password-updated"),
});
export const sentSchema = z.strictObject({
    kind: z.literal("sent"),
});

export const createDraftSchema = z.strictObject({
    id: draftIdSchema,
    fields: draftInputSchema,
});

export const saveDraftSchema = z.strictObject({
    fields: draftInputSchema,
});

export const draftSummarySchema = z.strictObject({
    id: draftIdSchema,
    ...draftFieldsSchema.pick({
        title: true,
        description: true,
        garment_type: true,
        size_system: true,
        size_label: true,
        price_usd_cents: true,
    }).shape,
    coverPhotoUrl: z.url({ protocol: /^https?$/ }).nullable(),
});
export type DraftSummary = z.infer<typeof draftSummarySchema>;

export const listingsSchema = z.strictObject({
    listings: z.array(draftSummarySchema),
});

export const loadedDraftSchema = z.strictObject({
    kind: z.literal("loaded"),
    snapshot: draftSnapshotSchema,
});

export const errorSchema = z.strictObject({
    kind: z.literal("error"),
    message: z.string(),
});

export const createPhotoUploadSchema = z.strictObject({
    mimeType: photoMimeTypeSchema,
    byteSize: z.number().int().min(1).max(maxPhotoBytes),
});
export type CreatePhotoUpload = z.infer<typeof createPhotoUploadSchema>;

export const photoUploadSchema = z.strictObject({
    photoId: photoIdSchema,
    uploadUrl: z.url({ protocol: /^https?$/ }),
    expiresAt: z.iso.datetime({ offset: true }),
});
export type PhotoUpload = z.infer<typeof photoUploadSchema>;

export const listingPhotoResponseSchema = z.strictObject({
    photo: listingPhotoSchema,
});

export const listingPhotosSchema = z.strictObject({
    photos: z.array(listingPhotoSchema),
});

export const reorderPhotosSchema = z.strictObject({
    photoIds: z.array(photoIdSchema).max(maxPhotosPerListing),
});

export const pairingCodePattern = /^[2-9A-HJ-NP-TV-Z]{4}-[2-9A-HJ-NP-TV-Z]{4}$/;

export const pairedBrowserSchema = z.strictObject({
    id: z.uuid(),
    label: z.string().min(1).max(120),
    extensionVersion: z.string().min(1).max(32),
    pairedAt: z.iso.datetime({ offset: true }),
    lastSeenAt: z.iso.datetime({ offset: true }),
});
export type PairedBrowser = z.infer<typeof pairedBrowserSchema>;

export const pairedBrowserStatusSchema = z.strictObject({
    browser: pairedBrowserSchema.nullable(),
});
export type PairedBrowserStatus = z.infer<typeof pairedBrowserStatusSchema>;

export const pairingCodeResponseSchema = z.strictObject({
    code: z.string().regex(pairingCodePattern),
    expiresAt: z.iso.datetime({ offset: true }),
});
export type PairingCodeResponse = z.infer<typeof pairingCodeResponseSchema>;

export const extensionPairRequestSchema = z.strictObject({
    code: z.string().trim().min(8).max(16),
    label: z.string().trim().min(1).max(120),
    extensionVersion: z.string().trim().min(1).max(32),
});
export type ExtensionPairRequest = z.infer<typeof extensionPairRequestSchema>;

export const extensionPairResponseSchema = z.strictObject({
    token: z.string().startsWith("cents_pb_").min(20).max(128),
    browser: pairedBrowserSchema,
});
export type ExtensionPairResponse = z.infer<typeof extensionPairResponseSchema>;

export const extensionHeartbeatRequestSchema = z.strictObject({
    extensionVersion: z.string().trim().min(1).max(32),
});
export type ExtensionHeartbeatRequest = z.infer<typeof extensionHeartbeatRequestSchema>;

export const extensionHeartbeatResponseSchema = z.strictObject({
    browser: pairedBrowserSchema,
});
export type ExtensionHeartbeatResponse = z.infer<typeof extensionHeartbeatResponseSchema>;

export const invalidFieldsMessage = "Check the draft fields. "
    + "Use a USD price from 0 to 21474836.47 with at most two decimal places.";
