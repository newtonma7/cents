import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { fixtureOrigin } from "./support/api";

const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2m8AAAAASUVORK5CYII=",
    "base64",
);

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

async function selectOption(page: Page, triggerLabel: string, optionLabel: string) {
    await page.getByRole("combobox", { name: triggerLabel, exact: true }).click();
    await page.getByRole("option", { name: optionLabel, exact: true }).click();
}

test("seller can upload, reorder, warn above 8 for Depop, and delete listing photos", async ({ page }) => {
    await signIn(page);
    await page.goto("/listings/new");

    // Only V1 platforms (Depop, Facebook Marketplace) are shown.
    await expect(page.getByText("Depop")).toBeVisible();
    await expect(page.getByText("Facebook Marketplace")).toBeVisible();
    await expect(page.getByText("Mercari")).toHaveCount(0);
    await expect(page.getByText("Grailed")).toHaveCount(0);
    await expect(page.getByText("eBay")).toHaveCount(0);

    // Queue 2 photos on create via file input, verify grid + grey '+' tile appear.
    await expect(page.locator("[data-slot='photo-drop']")).toBeVisible();
    await page.locator("input[type='file']").setInputFiles([
        { name: "first.png", mimeType: "image/png", buffer: pngBytes },
        { name: "second.png", mimeType: "image/png", buffer: pngBytes },
    ]);
    await expect(page.locator("[data-slot='photo-tile']")).toHaveCount(2);
    await expect(page.locator("[data-slot='photo-add']")).toBeVisible();
    await expect(page.locator("[data-slot='photo-tile']").first()).toContainText("cover");

    // Fill required draft fields and save.
    await page.getByLabel("Title", { exact: true }).fill("Vintage wool coat");
    await page.getByLabel("Description").fill("Warm wool coat in good condition.");
    await selectOption(page, "Category", "Outerwear");
    await page.getByLabel("Brand").fill("Burberry");
    await selectOption(page, "Size System", "US");
    await selectOption(page, "Size", "M");
    await selectOption(page, "Condition", "Good");
    await page.getByLabel("Price", { exact: true }).fill("120.00");
    await page.getByRole("button", { name: "Save Draft" }).click();
    await expect(page).toHaveURL(/\/listings$/);

    // Open the saved draft and verify both photos persisted.
    await page.getByRole("link", { name: "Vintage wool coat" }).click();
    await expect(page).toHaveURL(/\/listings\/[0-9a-f-]+$/);
    const tiles = page.locator("[data-slot='photo-tile']");
    await expect(tiles).toHaveCount(2);
    const firstId = await tiles.nth(0).getAttribute("data-photo-id");
    const secondId = await tiles.nth(1).getAttribute("data-photo-id");
    expect(firstId).toBeTruthy();
    expect(secondId).toBeTruthy();

    // Drag first tile onto second tile to reorder, then reload and verify persisted order.
    const box1 = await tiles.nth(0).boundingBox();
    const box2 = await tiles.nth(1).boundingBox();
    expect(box1 && box2).toBeTruthy();
    const reorderDone = page.waitForResponse(
        (res) => res.url().includes("/photos/order") && res.request().method() === "PUT",
    );
    await page.mouse.move(box1!.x + box1!.width / 2, box1!.y + box1!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box2!.x + box2!.width / 2, box2!.y + box2!.height / 2, { steps: 12 });
    await page.mouse.up();
    expect((await reorderDone).status()).toBe(200);

    await page.reload();
    await expect(tiles).toHaveCount(2);
    expect(await tiles.nth(0).getAttribute("data-photo-id")).toBe(secondId);
    expect(await tiles.nth(1).getAttribute("data-photo-id")).toBe(firstId);

    // Upload 7 more photos (total 9) and verify Depop 8-photo warning appears.
    await page.locator("input[type='file']").setInputFiles(
        Array.from({ length: 7 }, (_, i) => ({
            name: `extra-${i}.png`,
            mimeType: "image/png",
            buffer: pngBytes,
        })),
    );
    await expect(tiles).toHaveCount(9);
    await expect(page.getByText(/Depop uses the first 8 photos/i)).toBeVisible();

    // Delete one photo and verify count drops to 8 and warning disappears after reload.
    const deleteDone = page.waitForResponse(
        (res) => res.url().includes("/photos/") && res.request().method() === "DELETE",
    );
    await tiles.nth(0).locator("[data-slot='photo-remove']").click();
    expect((await deleteDone).status()).toBe(204);
    await expect(tiles).toHaveCount(8);

    await page.reload();
    await expect(tiles).toHaveCount(8);
    await expect(page.getByText(/Depop uses the first 8 photos/i)).toHaveCount(0);
});
