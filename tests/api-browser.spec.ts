import { expect, test } from "@playwright/test";
import { apiOrigin, apiSignIn, fixtureOrigin, mutationHeaders } from "./support/api";

const secondaryApiOrigin = "http://127.0.0.1:3002";

test("pairing, heartbeat, single-browser replacement, and manual unpair lifecycle works", async ({
    request,
}) => {
    await apiSignIn(request);

    // Initially unpaired.
    const initial = await request.get(`${apiOrigin}/api/browser`);
    expect(initial.status()).toBe(200);
    expect(await initial.json()).toEqual({ browser: null });

    // Generate pairing code.
    const codeRes = await request.post(`${apiOrigin}/api/browser/pairing-code`, {
        headers: mutationHeaders,
        data: {},
    });
    expect(codeRes.status()).toBe(201);
    const { code, expiresAt } = await codeRes.json();
    expect(code).toMatch(/^[2-9A-HJ-NP-TV-Z]{4}-[2-9A-HJ-NP-TV-Z]{4}$/);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());

    // Extension endpoints require application/json even when Origin is omitted.
    const wrongContentType = await request.post(`${apiOrigin}/api/extension/pair`, {
        headers: { "Content-Type": "text/plain" },
        data: "not-json",
    });
    expect(wrongContentType.status()).toBe(415);

    // Pair first browser without an Origin header (extension service worker).
    const pair1Res = await request.post(`${apiOrigin}/api/extension/pair`, {
        headers: { "Content-Type": "application/json" },
        data: { code, label: "Chrome on macOS", extensionVersion: "0.1.0" },
    });
    expect(pair1Res.status()).toBe(201);
    const pair1 = await pair1Res.json();
    expect(pair1.token).toMatch(/^cents_pb_/);
    expect(pair1.browser.label).toBe("Chrome on macOS");
    expect(pair1.browser.extensionVersion).toBe("0.1.0");

    // Reusing a consumed pairing code fails with 401.
    const reuseRes = await request.post(`${apiOrigin}/api/extension/pair`, {
        headers: { "Content-Type": "application/json" },
        data: { code, label: "Chrome on macOS", extensionVersion: "0.1.0" },
    });
    expect(reuseRes.status()).toBe(401);

    // Heartbeat updates extensionVersion and lastSeenAt.
    const hb1 = await request.post(`${apiOrigin}/api/extension/heartbeat`, {
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${pair1.token}`,
        },
        data: { extensionVersion: "0.1.1" },
    });
    expect(hb1.status()).toBe(200);
    const hb1Body = await hb1.json();
    expect(hb1Body.browser.id).toBe(pair1.browser.id);
    expect(hb1Body.browser.extensionVersion).toBe("0.1.1");

    // Seller sees the active browser.
    const status1 = await (await request.get(`${apiOrigin}/api/browser`)).json();
    expect(status1.browser.id).toBe(pair1.browser.id);
    expect(status1.browser.extensionVersion).toBe("0.1.1");

    // Pairing a second browser replaces and revokes the first.
    const code2Res = await request.post(`${apiOrigin}/api/browser/pairing-code`, {
        headers: mutationHeaders,
        data: {},
    });
    expect(code2Res.status()).toBe(201);
    const { code: code2 } = await code2Res.json();

    const pair2Res = await request.post(`${apiOrigin}/api/extension/pair`, {
        headers: { "Content-Type": "application/json" },
        data: { code: code2.toLowerCase().replace("-", ""), label: "Chrome on Linux", extensionVersion: "0.2.0" },
    });
    expect(pair2Res.status()).toBe(201);
    const pair2 = await pair2Res.json();
    expect(pair2.browser.id).not.toBe(pair1.browser.id);
    expect(pair2.browser.label).toBe("Chrome on Linux");

    // Old token is immediately revoked.
    const revokedHb = await request.post(`${apiOrigin}/api/extension/heartbeat`, {
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${pair1.token}`,
        },
        data: { extensionVersion: "0.1.1" },
    });
    expect(revokedHb.status()).toBe(401);

    // New token works.
    const activeHb = await request.post(`${apiOrigin}/api/extension/heartbeat`, {
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${pair2.token}`,
        },
        data: { extensionVersion: "0.2.0" },
    });
    expect(activeHb.status()).toBe(200);

    // Manual unpair revokes the active browser and is idempotent.
    const del1 = await request.delete(`${apiOrigin}/api/browser`, {
        headers: mutationHeaders,
        data: {},
    });
    expect(del1.status()).toBe(204);
    expect(await (await request.get(`${apiOrigin}/api/browser`)).json()).toEqual({ browser: null });

    const afterUnpairHb = await request.post(`${apiOrigin}/api/extension/heartbeat`, {
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${pair2.token}`,
        },
        data: { extensionVersion: "0.2.0" },
    });
    expect(afterUnpairHb.status()).toBe(401);

    const del2 = await request.delete(`${apiOrigin}/api/browser`, {
        headers: mutationHeaders,
        data: {},
    });
    expect(del2.status()).toBe(204);
});

test("superseded, expired, invalid pairing codes and missing bearer tokens are rejected", async ({
    request,
}) => {
    await apiSignIn(request);

    // Generating a second code invalidates the first.
    const first = await (await request.post(`${apiOrigin}/api/browser/pairing-code`, {
        headers: mutationHeaders,
        data: {},
    })).json();
    const second = await (await request.post(`${apiOrigin}/api/browser/pairing-code`, {
        headers: mutationHeaders,
        data: {},
    })).json();

    const superseded = await request.post(`${apiOrigin}/api/extension/pair`, {
        headers: { "Content-Type": "application/json" },
        data: { code: first.code, label: "Chrome", extensionVersion: "0.1.0" },
    });
    expect(superseded.status()).toBe(401);

    // Expiring active codes causes exchange to fail with 401.
    await request.post(`${fixtureOrigin}/test/expire-pairing-codes`, { data: {} });
    const expired = await request.post(`${apiOrigin}/api/extension/pair`, {
        headers: { "Content-Type": "application/json" },
        data: { code: second.code, label: "Chrome", extensionVersion: "0.1.0" },
    });
    expect(expired.status()).toBe(401);

    // Invalid characters (0/O/1/I/L) are rejected with 401.
    const badCode = await request.post(`${apiOrigin}/api/extension/pair`, {
        headers: { "Content-Type": "application/json" },
        data: { code: "0000-1111", label: "Chrome", extensionVersion: "0.1.0" },
    });
    expect(badCode.status()).toBe(401);

    // Missing Bearer token on heartbeat fails with 401.
    const missingToken = await request.post(`${apiOrigin}/api/extension/heartbeat`, {
        headers: { "Content-Type": "application/json" },
        data: { extensionVersion: "0.1.0" },
    });
    expect(missingToken.status()).toBe(401);
});

test("paired browsers are isolated across sellers", async ({ playwright }) => {
    const sellerA = await playwright.request.newContext();
    const sellerB = await playwright.request.newContext();
    try {
        await apiSignIn(sellerA);
        await apiSignIn(sellerB);

        const { code } = await (await sellerA.post(`${apiOrigin}/api/browser/pairing-code`, {
            headers: mutationHeaders,
            data: {},
        })).json();
        const pairRes = await sellerA.post(`${apiOrigin}/api/extension/pair`, {
            headers: { "Content-Type": "application/json" },
            data: { code, label: "Seller A Chrome", extensionVersion: "0.1.0" },
        });
        expect(pairRes.status()).toBe(201);
        const { token, browser } = await pairRes.json();

        // Seller B cannot see Seller A's paired browser.
        expect(await (await sellerB.get(`${apiOrigin}/api/browser`)).json()).toEqual({
            browser: null,
        });

        // Seller B revoking does not affect Seller A.
        expect((await sellerB.delete(`${apiOrigin}/api/browser`, {
            headers: mutationHeaders,
            data: {},
        })).status()).toBe(204);

        const sellerAStatus = await (await sellerA.get(`${apiOrigin}/api/browser`)).json();
        expect(sellerAStatus.browser.id).toBe(browser.id);

        const hb = await sellerA.post(`${apiOrigin}/api/extension/heartbeat`, {
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
            },
            data: { extensionVersion: "0.1.0" },
        });
        expect(hb.status()).toBe(200);
    } finally {
        await sellerA.dispose();
        await sellerB.dispose();
    }
});

test("extension pairing endpoint enforces per-IP rate limiting", async ({ request }) => {
    // Exercise rate limiting against the secondary API instance (port 3002) so port 3001 stays clean.
    for (let i = 0; i < 10; i++) {
        const res = await request.post(`${secondaryApiOrigin}/api/extension/pair`, {
            headers: { "Content-Type": "application/json" },
            data: { code: "2345-6789", label: "Chrome", extensionVersion: "0.1.0" },
        });
        expect(res.status()).toBe(401);
    }
    const limited = await request.post(`${secondaryApiOrigin}/api/extension/pair`, {
        headers: { "Content-Type": "application/json" },
        data: { code: "2345-6789", label: "Chrome", extensionVersion: "0.1.0" },
    });
    expect(limited.status()).toBe(429);
});
