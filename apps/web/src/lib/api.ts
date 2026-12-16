import {
    listingPhotoResponseSchema,
    listingPhotosSchema,
    listingsSchema,
    loadedDraftSchema,
    mutationResultSchema,
    pairedBrowserStatusSchema,
    pairingCodeResponseSchema,
    passwordUpdatedSchema,
    photoUploadSchema,
    sentSchema,
    sessionSchema,
    signedInSchema,
    type CreatePhotoUpload,
    type DraftInput,
    type DraftMutationResult,
    type ListingPhoto,
    type PasswordChange,
    type PasswordLogin,
} from "@cents/contracts";

export class ApiError extends Error {
    constructor(readonly status: number) {
        super("The API request failed.");
    }
}

async function read<T>(
    path: string,
    schema: { parse(value: unknown): T },
    init?: RequestInit,
    statuses: readonly number[] = [200],
): Promise<T> {
    const response = await fetch(path, {
        ...init,
        credentials: "same-origin",
        cache: "no-store",
        headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    });
    if (!statuses.includes(response.status)) {
        throw new ApiError(response.status);
    }
    const body: unknown = await response.json();
    return schema.parse(body);
}

export const session = () => read("/api/session", sessionSchema);

export const listDrafts = () => read("/api/listings", listingsSchema);

export const getDraft = (id: string) =>
    read("/api/listings/" + encodeURIComponent(id), loadedDraftSchema);

export async function changePassword(input: PasswordChange): Promise<
    | { kind: "password-updated" }
    | { kind: "error"; message: string; reauthentication: boolean }
> {
    try {
        return await read("/api/account/password", passwordUpdatedSchema, {
            method: "PUT",
            body: JSON.stringify(input),
        });
    } catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        return {
            kind: "error",
            message: status === 401
                ? "Your session is no longer valid. "
                    + "Sign in again before changing your password."
                : status === 403
                    ? "Sign out, then sign in again with a fresh magic link. "
                        + "Complete any additional verification if prompted."
                    : status === 422
                        ? "Choose matching passwords of at least 12 characters "
                            + "that meet your account requirements."
                        : "We could not confirm the password change. "
                            + "Try signing in with the new password before retrying.",
            reauthentication: status === 403,
        };
    }
}

export async function passwordLogin(input: PasswordLogin): Promise<
    { kind: "signed-in" } | { kind: "error"; message: string }
> {
    try {
        return await read("/api/auth/password", signedInSchema, {
            method: "POST",
            body: JSON.stringify(input),
        });
    } catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        return {
            kind: "error",
            message: status === 401
                ? "Email or password is incorrect."
                : status === 422
                    ? "Enter a valid email address and password."
                    : "Sign-in is temporarily unavailable. Try again.",
        };
    }
}

export async function logout(): Promise<void> {
    const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: "{}",
    });
    if (response.status !== 204) {
        throw new ApiError(response.status);
    }
}

export async function requestMagicLink(email: string): Promise<
    { kind: "sent" } | { kind: "error"; message: string }
> {
    try {
        return await read("/api/auth/magic-link", sentSchema, {
            method: "POST",
            body: JSON.stringify({ email }),
        });
    } catch (error) {
        return {
            kind: "error",
            message: error instanceof ApiError && error.status === 422
                ? "Enter a valid email address."
                : "We could not send that link. Try again.",
        };
    }
}

export async function submitDraft(
    input:
        | { mode: "create"; id: string; fields: DraftInput }
        | { mode: "edit"; id: string; fields: DraftInput },
): Promise<DraftMutationResult> {
    const creating = input.mode === "create";
    try {
        return await read(
            creating ? "/api/listings" : "/api/listings/" + encodeURIComponent(input.id),
            mutationResultSchema,
            {
                method: creating ? "POST" : "PUT",
                body: JSON.stringify(
                    creating ? { id: input.id, fields: input.fields } : { fields: input.fields },
                ),
            },
            [200, 201, 404, 409, 422],
        );
    } catch (error) {
        return {
            kind: "error",
            message: error instanceof ApiError && error.status === 401
                ? "Sign in to save a draft."
                : creating
                    ? "We could not save this draft. Try again."
                    : "We could not save this draft. Your changes are still here. Try again.",
        };
    }
}

export async function loadDraft(id: string) {
    try {
        return await getDraft(id);
    } catch (error) {
        return {
            kind: "error" as const,
            message: error instanceof ApiError && error.status === 404
                ? "This draft is no longer available."
                : "We could not load this draft. Your changes are still here. Try again.",
        };
    }
}

export const listListingPhotos = (id: string) =>
    read(`/api/listings/${encodeURIComponent(id)}/photos`, listingPhotosSchema);

export async function uploadListingPhoto(
    listingId: string,
    file: File,
): Promise<ListingPhoto> {
    const input: CreatePhotoUpload = {
        mimeType: file.type as CreatePhotoUpload["mimeType"],
        byteSize: file.size,
    };
    const upload = await read(
        `/api/listings/${encodeURIComponent(listingId)}/photos/upload-url`,
        photoUploadSchema,
        { method: "POST", body: JSON.stringify(input) },
        [201],
    );
    const put = await fetch(upload.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
    });
    if (!put.ok) {
        throw new ApiError(put.status);
    }
    const { photo } = await read(
        `/api/listings/${encodeURIComponent(listingId)}/photos/`
            + `${encodeURIComponent(upload.photoId)}/confirm`,
        listingPhotoResponseSchema,
        { method: "POST", body: "{}" },
    );
    return photo;
}

export async function reorderListingPhotos(
    listingId: string,
    photoIds: ReadonlyArray<string>,
): Promise<ListingPhoto[]> {
    const { photos } = await read(
        `/api/listings/${encodeURIComponent(listingId)}/photos/order`,
        listingPhotosSchema,
        { method: "PUT", body: JSON.stringify({ photoIds }) },
    );
    return photos;
}

export async function deleteListingPhoto(listingId: string, photoId: string): Promise<void> {
    const response = await fetch(
        `/api/listings/${encodeURIComponent(listingId)}/photos/${encodeURIComponent(photoId)}`,
        {
            method: "DELETE",
            credentials: "same-origin",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: "{}",
        },
    );
    if (response.status !== 204) {
        throw new ApiError(response.status);
    }
}

export const getPairedBrowser = () => read("/api/browser", pairedBrowserStatusSchema);

export const createPairingCode = () =>
    read(
        "/api/browser/pairing-code",
        pairingCodeResponseSchema,
        { method: "POST", body: "{}" },
        [201],
    );

export async function revokePairedBrowser(): Promise<void> {
    const response = await fetch("/api/browser", {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: "{}",
    });
    if (response.status !== 204) {
        throw new ApiError(response.status);
    }
}
