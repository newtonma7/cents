import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { apiOrigin, fixtureOrigin } from "./support/api";

async function signIn(page: Page) {
    const email = `${randomUUID()}@example.com`;
    await page.goto("/");
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Send magic link" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    const { link } = await (await page.request.get(`${fixtureOrigin}/test/inbox?email=${email}`)).json();
    await page.goto(link);
    await expect(page).toHaveURL(/\/listings$/);
}

test("seller can pair via manual code, see live updates, replace via one-click bridge, and unpair", async ({
    page,
}) => {
    await signIn(page);

    // Navigate to /account/browser via the account menu.
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Paired browser" }).click();
    await expect(page).toHaveURL(/\/account\/browser$/);
    await expect(page.getByText("Not connected")).toBeVisible();

    // Open collapsible manual pairing code fallback and generate a code.
    await page.getByRole("button", { name: "Manual pairing code" }).click();
    await page.getByRole("button", { name: "Generate pairing code" }).click();
    const codeLocator = page.getByTestId("manual-pairing-code");
    await expect(codeLocator).toBeVisible();
    const code = (await codeLocator.textContent())?.trim() ?? "";
    expect(code).toMatch(/^[2-9A-HJ-NP-TV-Z]{4}-[2-9A-HJ-NP-TV-Z]{4}$/);
    await expect(page.getByTestId("pairing-code-countdown")).toContainText(/Expires in \d+:\d{2}/);

    // Simulate the extension exchanging the manual code.
    const pair1Res = await page.request.post(`${apiOrigin}/api/extension/pair`, {
        headers: { "Content-Type": "application/json" },
        data: { code, label: "Chrome on macOS", extensionVersion: "0.1.0" },
    });
    expect(pair1Res.status()).toBe(201);
    const pair1 = await pair1Res.json();

    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await expect(page.getByTestId("browser-label")).toHaveText("Chrome on macOS");
    await expect(page.getByTestId("browser-version")).toHaveText("0.1.0");

    // Simulate a heartbeat updating the extension version.
    const hbRes = await page.request.post(`${apiOrigin}/api/extension/heartbeat`, {
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${pair1.token}`,
        },
        data: { extensionVersion: "0.1.2" },
    });
    expect(hbRes.status()).toBe(200);
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByTestId("browser-version")).toHaveText("0.1.2");

    // Simulate the Cents extension bridge for one-click auto-connect on ?connect=1.
    await page.addInitScript(() => {
        window.addEventListener("message", async (event: MessageEvent) => {
            if (event.source !== window || event.origin !== window.location.origin) {
                return;
            }
            const data = event.data;
            if (!data || data.source !== "cents-web") {
                return;
            }
            if (data.type === "CENTS_EXT_PING") {
                window.postMessage(
                    { source: "cents-extension", type: "CENTS_EXT_PONG", version: "0.3.0" },
                    window.location.origin,
                );
                return;
            }
            if (data.type === "CENTS_EXT_PAIR") {
                const res = await fetch("/api/extension/pair", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        code: data.code,
                        label: "Chrome on Windows",
                        extensionVersion: "0.3.0",
                    }),
                });
                const body = await res.json();
                (window as unknown as { __pairedToken?: string }).__pairedToken = body.token;
                window.postMessage(
                    {
                        source: "cents-extension",
                        type: "CENTS_EXT_PAIR_RESULT",
                        requestId: data.requestId,
                        ok: res.ok,
                        browser: body.browser,
                    },
                    window.location.origin,
                );
            }
        });
    });

    await page.goto("/account/browser?connect=1");
    await expect(page.getByText("This browser is now paired with your Cents account.")).toBeVisible();
    await expect(page.getByTestId("browser-label")).toHaveText("Chrome on Windows");
    await expect(page.getByTestId("browser-version")).toHaveText("0.3.0");
    await expect(page).toHaveURL(/\/account\/browser$/);

    // Previous browser token was revoked by replacement.
    const oldHb = await page.request.post(`${apiOrigin}/api/extension/heartbeat`, {
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${pair1.token}`,
        },
        data: { extensionVersion: "0.1.2" },
    });
    expect(oldHb.status()).toBe(401);

    const replacementToken = await page.evaluate(
        () => (window as unknown as { __pairedToken?: string }).__pairedToken ?? "",
    );
    expect(replacementToken).toMatch(/^cents_pb_/);

    // Unpair via confirmation dialog.
    await page.getByRole("button", { name: "Unpair browser" }).click();
    await expect(page.getByRole("heading", { name: "Unpair this browser?" })).toBeVisible();
    await page.getByRole("button", { name: "Confirm unpair" }).click();

    await expect(page.getByText("Not connected")).toBeVisible();
    await expect(page.getByText("Paired browser disconnected.")).toBeVisible();

    // Replacement token is now revoked.
    const revokedHb = await page.request.post(`${apiOrigin}/api/extension/heartbeat`, {
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${replacementToken}`,
        },
        data: { extensionVersion: "0.3.0" },
    });
    expect(revokedHb.status()).toBe(401);
});
