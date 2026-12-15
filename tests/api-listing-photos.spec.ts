import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import {
    apiOrigin, apiSignIn, fixtureOrigin, mutationHeaders, validDraftInput,
} from "./support/api";

const unconfiguredApiOrigin = "http://127.0.0.1:3002";
const samplePng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m8AAAAASUVORK5CYII=",
    "base64",
);
const sampleJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

async function createListing(request: APIRequestContext, title = "Photo listing") {
    const id = randomUUID();
    const res = await request.post(apiOrigin + "/api/listings", {
        headers: mutationHeaders,
        data: { id, fields: { ...validDraftInput, title } },
    });
    expect(res.status()).toBe(201);
    return id;
}

async function uploadPhoto(
    request: APIRequestContext,
    listingId: string,
    bytes: Buffer = samplePng,
    mimeType: "image/png" | "image/jpeg" | "image/webp" = "image/png",
) {
    const uploadRes = await request.post(`${apiOrigin}/api/listings/${listingId}/photos/upload-url`, {
        headers: mutationHeaders,
        data: { mimeType, byteSize: bytes.length },
    });
    expect(uploadRes.status()).toBe(201);
    const { photoId, uploadUrl } = await uploadRes.json();
    const putRes = await request.put(uploadUrl, {
        headers: { "Content-Type": mimeType },
        data: bytes,
    });
    expect(putRes.status()).toBe(200);
    const confirmRes = await request.post(
        `${apiOrigin}/api/listings/${listingId}/photos/${photoId}/confirm`,
        { headers: mutationHeaders, data: {} },
    );
    expect(confirmRes.status()).toBe(200);
    const { photo } = await confirmRes.json();
    return photo as { id: string; mimeType: string; byteSize: number; position: number; url: string };
}

test("upload, confirm, list, reorder, cover summary, and delete lifecycle works", async ({ request }) => {
    await apiSignIn(request);
    const listingId = await createListing(request, "Jacket with photos");

    const p1 = await uploadPhoto(request, listingId, samplePng, "image/png");
    const p2 = await uploadPhoto(request, listingId, sampleJpeg, "image/jpeg");
    expect(p1.position).toBe(0);
    expect(p2.position).toBe(1);

    // Confirming an already-ready photo is idempotent.
    const repeatConfirm = await request.post(
        `${apiOrigin}/api/listings/${listingId}/photos/${p1.id}/confirm`,
        { headers: mutationHeaders, data: {} },
    );
    expect(repeatConfirm.status()).toBe(200);
    expect((await repeatConfirm.json()).photo.position).toBe(0);

    // Signed read URL returns the uploaded image bytes.
    const fetched = await request.get(p1.url);
    expect(fetched.status()).toBe(200);
    expect(Buffer.from(await fetched.body())).toEqual(samplePng);

    // Reorder swaps positions 0 and 1.
    const reorderRes = await request.put(`${apiOrigin}/api/listings/${listingId}/photos/order`, {
        headers: mutationHeaders,
        data: { photoIds: [p2.id, p1.id] },
    });
    expect(reorderRes.status()).toBe(200);
    const { photos: reordered } = await reorderRes.json();
    expect(reordered.map((p: { id: string; position: number }) => [p.id, p.position])).toEqual([
        [p2.id, 0],
        [p1.id, 1],
    ]);

    // Dashboard summary exposes the new cover photo URL.
    const listRes = await request.get(`${apiOrigin}/api/listings`);
    const { listings } = await listRes.json();
    const summary = listings.find((item: { id: string }) => item.id === listingId);
    expect(summary.coverPhotoUrl).toContain(p2.id);

    // Delete position 0 and verify remaining photo compacts to position 0 and R2 object is removed.
    const delRes = await request.delete(`${apiOrigin}/api/listings/${listingId}/photos/${p2.id}`, {
        headers: mutationHeaders,
        data: {},
    });
    expect(delRes.status()).toBe(204);
    expect((await request.get(p2.url)).status()).toBe(404);

    const afterDelete = await (await request.get(`${apiOrigin}/api/listings/${listingId}/photos`)).json();
    expect(afterDelete.photos).toHaveLength(1);
    expect(afterDelete.photos[0].id).toBe(p1.id);
    expect(afterDelete.photos[0].position).toBe(0);
});

test("photo endpoints enforce MIME, size, R2 HEAD verification, reorder, and 10-photo limits", async ({ request }) => {
    await apiSignIn(request);
    const listingId = await createListing(request, "Validation listing");

    const badMime = await request.post(`${apiOrigin}/api/listings/${listingId}/photos/upload-url`, {
        headers: mutationHeaders,
        data: { mimeType: "image/gif", byteSize: 100 },
    });
    expect(badMime.status()).toBe(422);

    const tooLarge = await request.post(`${apiOrigin}/api/listings/${listingId}/photos/upload-url`, {
        headers: mutationHeaders,
        data: { mimeType: "image/png", byteSize: 10 * 1024 * 1024 + 1 },
    });
    expect(tooLarge.status()).toBe(422);

    // Confirm without uploading to R2 fails with 409.
    const pendingRes = await request.post(`${apiOrigin}/api/listings/${listingId}/photos/upload-url`, {
        headers: mutationHeaders,
        data: { mimeType: "image/png", byteSize: samplePng.length },
    });
    expect(pendingRes.status()).toBe(201);
    const pending = await pendingRes.json();
    const missingConfirm = await request.post(
        `${apiOrigin}/api/listings/${listingId}/photos/${pending.photoId}/confirm`,
        { headers: mutationHeaders, data: {} },
    );
    expect(missingConfirm.status()).toBe(409);

    // Uploading mismatched bytes fails confirm with 422.
    await request.put(pending.uploadUrl, {
        headers: { "Content-Type": "image/png" },
        data: Buffer.from("short"),
    });
    const mismatchConfirm = await request.post(
        `${apiOrigin}/api/listings/${listingId}/photos/${pending.photoId}/confirm`,
        { headers: mutationHeaders, data: {} },
    );
    expect(mismatchConfirm.status()).toBe(422);

    // Fill to 10 photos and verify 11th is rejected with 409.
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
        const photo = await uploadPhoto(request, listingId, samplePng, "image/png");
        ids.push(photo.id);
    }
    const eleventh = await request.post(`${apiOrigin}/api/listings/${listingId}/photos/upload-url`, {
        headers: mutationHeaders,
        data: { mimeType: "image/png", byteSize: samplePng.length },
    });
    expect(eleventh.status()).toBe(409);

    // Reorder missing an ID is rejected with 422.
    const badOrder = await request.put(`${apiOrigin}/api/listings/${listingId}/photos/order`, {
        headers: mutationHeaders,
        data: { photoIds: ids.slice(0, 9) },
    });
    expect(badOrder.status()).toBe(422);
});

test("photo endpoints isolate sellers and return 503 when R2 is unconfigured", async ({ playwright }) => {
    const sellerA = await playwright.request.newContext();
    const sellerB = await playwright.request.newContext();
    const unconfigured = await playwright.request.newContext();
    try {
        await apiSignIn(sellerA);
        const listingId = await createListing(sellerA, "Seller A listing");
        const photo = await uploadPhoto(sellerA, listingId, samplePng, "image/png");

        await apiSignIn(sellerB);
        expect((await sellerB.get(`${apiOrigin}/api/listings/${listingId}/photos`)).status()).toBe(404);
        expect((await sellerB.post(`${apiOrigin}/api/listings/${listingId}/photos/upload-url`, {
            headers: mutationHeaders,
            data: { mimeType: "image/png", byteSize: samplePng.length },
        })).status()).toBe(404);
        expect((await sellerB.put(`${apiOrigin}/api/listings/${listingId}/photos/order`, {
            headers: mutationHeaders,
            data: { photoIds: [photo.id] },
        })).status()).toBe(404);
        expect((await sellerB.delete(`${apiOrigin}/api/listings/${listingId}/photos/${photo.id}`, {
            headers: mutationHeaders,
            data: {},
        })).status()).toBe(404);

        // Sign in against the second Express instance (port 3002, no R2_* env vars).
        const email = `${randomUUID()}@example.com`;
        const siteOrigin = "https://cents.example.test";
        expect((await unconfigured.post(unconfiguredApiOrigin + "/api/auth/magic-link", {
            headers: { Origin: siteOrigin },
            data: { email },
        })).status()).toBe(200);
        const { link } = await (await unconfigured.get(fixtureOrigin + "/test/inbox?email=" + email)).json();
        const callback = new URL(link);
        callback.protocol = "http:";
        callback.host = new URL(unconfiguredApiOrigin).host;
        const confirm = await unconfigured.get(callback.toString(), { maxRedirects: 0 });
        expect(confirm.status()).toBe(303);
        const cookieHeader = confirm.headersArray()
            .filter((header) => header.name.toLowerCase() === "set-cookie")
            .map((header) => header.value.split(";")[0])
            .join("; ");

        const res = await unconfigured.get(`${unconfiguredApiOrigin}/api/listings/${listingId}/photos`, {
            headers: { Cookie: cookieHeader },
        });
        expect(res.status()).toBe(503);
    } finally {
        await sellerA.dispose();
        await sellerB.dispose();
        await unconfigured.dispose();
    }
});
