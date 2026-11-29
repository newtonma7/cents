import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const apiOrigin = "http://127.0.0.1:3001";
export const webOrigin = "http://127.0.0.1:3000";
export const fixtureOrigin = "http://127.0.0.1:54321";
export const mutationHeaders = { Origin: webOrigin };

export const validDraftInput = {
    title: "Sample shirt",
    description: "A linen shirt in good condition.",
    garment_type: "shirt",
    size_system: "UK",
    size_label: "M",
    condition: "Good",
    brand: "Cents sample",
    price_usd: "1.25",
};

export async function fillRequiredDraftFields(
    page: Page, overrides: Partial<typeof validDraftInput> = {},
) {
    const fields = { ...validDraftInput, ...overrides };
    await page.getByLabel("Title", { exact: true }).fill(fields.title);
    await page.getByLabel("Description").fill(fields.description);
    await page.getByLabel("Garment type").selectOption(fields.garment_type);
    await page.getByLabel("Size system").selectOption(fields.size_system);
    await page.getByLabel("Size label").selectOption(fields.size_label);
    await page.getByLabel("Condition", { exact: true }).selectOption(fields.condition);
    await page.getByLabel("Brand").fill(fields.brand);
    await page.getByLabel("Price (USD)").fill(fields.price_usd);
}

export async function apiSignIn(request: APIRequestContext, email = `${randomUUID()}@example.com`) {
  expect((await request.post(apiOrigin + "/api/auth/magic-link", {
    headers: mutationHeaders, data: { email },
  })).status()).toBe(200);
  const { link } = await (await request.get(fixtureOrigin + "/test/inbox?email=" + email)).json();
  const callback = new URL(link);
  callback.host = new URL(apiOrigin).host;
  expect((await request.get(callback.toString(), { maxRedirects: 0 })).status()).toBe(303);
  return email;
}
