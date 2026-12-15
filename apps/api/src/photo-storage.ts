import { AwsClient } from "aws4fetch";
import { Context, Data, Effect } from "effect";
import type { PhotoMimeType } from "@cents/contracts";
import type { R2Config } from "./config.js";

const uploadTtlSeconds = 300;
const readTtlSeconds = 900;

export class PhotoStorageUnavailable extends Data.TaggedError("PhotoStorageUnavailable")<{
    readonly reason: string;
}> {}

export type StoredPhotoHead = {
    readonly mimeType: string;
    readonly byteSize: number;
};

export type SignedUpload = {
    readonly url: string;
    readonly expiresAt: string;
};

export class PhotoStorage extends Context.Service<PhotoStorage, {
    readonly signUpload: (
        key: string,
        mimeType: PhotoMimeType,
        byteSize: number,
    ) => Effect.Effect<SignedUpload, PhotoStorageUnavailable>;
    readonly signRead: (key: string) => Effect.Effect<string, PhotoStorageUnavailable>;
    readonly headObject: (
        key: string,
    ) => Effect.Effect<StoredPhotoHead | null, PhotoStorageUnavailable>;
    readonly deleteObject: (key: string) => Effect.Effect<void, PhotoStorageUnavailable>;
}>()("@cents/api/photo-storage/PhotoStorage") {}

export function makePhotoStorage(config: R2Config): PhotoStorage["Service"] {
    const aws = new AwsClient({
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        service: "s3",
        region: "auto",
    });
    const objectUrl = (key: string) => {
        const encodedKey = key.split("/").map(encodeURIComponent).join("/");
        return `${config.endpoint}/${encodeURIComponent(config.bucket)}/${encodedKey}`;
    };

    return {
        signUpload: (key, mimeType, byteSize) => Effect.tryPromise({
            try: async () => {
                const target = `${objectUrl(key)}?X-Amz-Expires=${uploadTtlSeconds}`;
                const signed = await aws.sign(target, {
                    method: "PUT",
                    headers: {
                        "Content-Type": mimeType,
                        "Content-Length": String(byteSize),
                    },
                    aws: { signQuery: true, allHeaders: true },
                });
                const expiresAt = new Date(Date.now() + uploadTtlSeconds * 1000).toISOString();
                return { url: signed.url, expiresAt };
            },
            catch: () => new PhotoStorageUnavailable({ reason: "sign-upload" }),
        }),
        signRead: (key) => Effect.tryPromise({
            try: async () => {
                const target = `${objectUrl(key)}?X-Amz-Expires=${readTtlSeconds}`;
                const signed = await aws.sign(target, {
                    method: "GET",
                    aws: { signQuery: true },
                });
                return signed.url;
            },
            catch: () => new PhotoStorageUnavailable({ reason: "sign-read" }),
        }),
        headObject: (key) => Effect.tryPromise({
            try: async () => {
                const response = await aws.fetch(objectUrl(key), { method: "HEAD" });
                if (response.status === 404) {
                    return null;
                }
                if (!response.ok) {
                    throw new Error(`HEAD ${response.status}`);
                }
                const mimeType = (response.headers.get("content-type") ?? "").split(";")[0].trim();
                const byteSize = Number(response.headers.get("content-length") ?? "0");
                return { mimeType, byteSize };
            },
            catch: () => new PhotoStorageUnavailable({ reason: "head" }),
        }),
        deleteObject: (key) => Effect.tryPromise({
            try: async () => {
                const response = await aws.fetch(objectUrl(key), { method: "DELETE" });
                if (!response.ok && response.status !== 404) {
                    throw new Error(`DELETE ${response.status}`);
                }
            },
            catch: () => new PhotoStorageUnavailable({ reason: "delete" }),
        }),
    };
}
