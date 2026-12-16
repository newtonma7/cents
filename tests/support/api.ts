import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { garmentTypeLabels } from "@cents/contracts";

export const apiOrigin = "http://127.0.0.1:3001";
export const webOrigin = "http://127.0.0.1:3000";
export const fixtureOrigin = "http://127.0.0.1:54321";
export const mutationHeaders = { Origin: webOrigin };

export const validDraftInput = {
    title: "Sample shirt",
    description: "A linen shirt in good condition.",
    garment_type: "shirt" as keyof typeof garmentTypeLabels,
    size_system: "UK",
    size_label: "M",
    condition: "Good",
    brand: "Cents sample",
    price_usd: "1.25",
};

export async function selectCombobox(page: Page, triggerLabel: string, optionLabel: string) {
    await page.getByRole("combobox", { name: triggerLabel, exact: true }).click();
    await page.getByRole("option", { name: optionLabel, exact: true }).click();
}

export async function fillRequiredDraftFields(
    page: Page, overrides: Partial<typeof validDraftInput> = {},
) {
    const fields = { ...validDraftInput, ...overrides };
    await page.getByLabel("Title", { exact: true }).fill(fields.title);
    await page.getByLabel("Description").fill(fields.description);
    await selectCombobox(page, "Category", garmentTypeLabels[fields.garment_type]);
    await selectCombobox(page, "Size System", fields.size_system);
    await selectCombobox(page, "Size", fields.size_label);
    await selectCombobox(page, "Condition", fields.condition);
    await page.getByLabel("Brand").fill(fields.brand);
    await page.getByLabel("Price", { exact: true }).fill(fields.price_usd);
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
