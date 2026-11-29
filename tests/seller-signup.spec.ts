import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { z } from "zod";
import { fillRequiredDraftFields } from "./support/api";

async function requestMagicLink(
  page: Page,
  request: APIRequestContext,
  email: string,
) {
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send magic link" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();

  const message = await request.get(
    `http://127.0.0.1:54321/test/inbox?email=${encodeURIComponent(email)}`,
  );
  expect(message.ok()).toBeTruthy();
  const { link } = z.object({ link: z.url() }).parse(await message.json());
  return link;
}

test("a Seller can create an account and return with magic links", async ({
  page,
  request,
}) => {
  const email = "seller@example.com";

  await page.goto("/");
  const firstLink = await requestMagicLink(page, request, email);

  await page.goto(firstLink);
  await expect(page).toHaveURL(/\/listings$/);
  await expect(
    page.getByRole("heading", { name: "Canonical Listings", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("No Canonical Listings yet.")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Create Canonical Listing" }),
  ).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/listings");
  await expect(page).toHaveURL("/");

  const returningLink = await requestMagicLink(page, request, email);

  expect(returningLink).not.toBe(firstLink);
  await page.goto(returningLink);
  await expect(page).toHaveURL(/\/listings$/);
});

test("a Seller can sign out and another Seller can sign in", async ({ page, request }) => {
  const sellerA = "seller-a-logout@example.com";
  await page.goto("/");
  const linkA = await requestMagicLink(page, request, sellerA);
  await page.goto(linkA);
  await expect(page.getByText(sellerA)).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
  const sessionStatus = await page.evaluate(async () => (await fetch("/api/session")).status);
  expect(sessionStatus).toBe(401);
  await page.goto("/listings");
  await expect(page).toHaveURL("/");

  const sellerB = "seller-b-logout@example.com";
  const linkB = await requestMagicLink(page, request, sellerB);
  await page.goto(linkB);
  await expect(page.getByText(sellerB)).toBeVisible();
  await expect(page.getByText(sellerA)).toHaveCount(0);
});

test("a logout outage shows retry and does not navigate until retry succeeds", async ({ page, request }) => {
  await page.goto("/");
  const link = await requestMagicLink(page, request, "logout-retry@example.com");
  await page.goto(link);
  expect((await request.post("http://127.0.0.1:54321/test/auth", {
    data: { fault: "logout-outage" },
  })).ok()).toBeTruthy();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "We could not complete sign out. Try again." })).toBeVisible();
  await expect(page).toHaveURL(/\/listings$/);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeEnabled();

  await request.post("http://127.0.0.1:54321/test/auth", { data: {} });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
});

test("a Seller can save and reload a Canonical Listing draft", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const link = await requestMagicLink(page, request, "draft-seller@example.com");
  await page.goto(link);
  await page.getByRole("link", { name: "Create Canonical Listing" }).click();

  await expect(page.getByRole("heading", { name: "Create a draft" })).toBeVisible();
    await fillRequiredDraftFields(page, {
        title: "Vintage denim jacket", description: "Blue, gently worn, size medium.",
    });
  const listingId = await page.locator('input[name="id"]').inputValue();
  await page.getByRole("button", { name: "Save draft" }).click();

  await expect(page).toHaveURL(/\/listings$/);
  await expect(page.getByRole("heading", { name: "Vintage denim jacket" })).toBeVisible();
  await expect(page.getByText("Blue, gently worn, size medium.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Vintage denim jacket" })).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/");
  const otherSellerLink = await requestMagicLink(
    page,
    request,
    "another-seller@example.com",
  );
  await page.goto(otherSellerLink);
  await expect(page.getByText("No Canonical Listings yet.")).toBeVisible();
  await expect(page.getByText("Vintage denim jacket")).toHaveCount(0);
  await page.getByRole("link", { name: "Create Canonical Listing" }).click();
    await fillRequiredDraftFields(page, { title: "Another seller's draft" });
  await page.locator('input[name="id"]').evaluate((input, id) => {
    input.setAttribute("value", id);
  }, listingId);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(
    page.getByText("We could not save this draft. Try again.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveValue("Another seller's draft");
});

test("native form validation blocks blank required listing fields", async ({ page, request }) => {
    await page.goto("/");
    const link = await requestMagicLink(page, request, "required-fields@example.com");
    await page.goto(link);
    await page.getByRole("link", { name: "Create Canonical Listing" }).click();
    const submit = page.getByRole("button", { name: "Save draft" });
    await expect(submit).toBeEnabled();
    for (const label of [
        "Title", "Description", "Garment type", "Size system", "Size label", "Condition",
        "Brand", "Price (USD)",
    ]) {
        await expect(page.getByLabel(label, { exact: true })).toHaveJSProperty("required", true);
    }
    const packageSize = page.getByRole("combobox", { name: "Package size" });
    await expect(packageSize).toHaveJSProperty("required", false);
    await expect(packageSize).toHaveValue("");
    const sizeLabel = page.getByRole("combobox", { name: "Size label" });
    const sizeOptions = await sizeLabel.locator("option").evaluateAll(
        (options: HTMLOptionElement[]) => options.map((option) => option.value),
    );
    expect(sizeOptions).toEqual(["", "XS", "S", "M", "L", "XL"]);
    await submit.click();
    await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
    await expect(page).toHaveURL(/\/listings\/new$/);
    expect(await (await page.request.get("/api/listings")).json()).toEqual({ listings: [] });
});

test("a Seller can retry the same draft after an insert failure", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const link = await requestMagicLink(page, request, "retry-seller@example.com");
  await page.goto(link);
  await page.getByRole("link", { name: "Create Canonical Listing" }).click();
    await fillRequiredDraftFields(page, {
        title: "Retry this draft", description: "Keep both fields on retry.",
    });
  const id = await page.locator('input[name="id"]').inputValue();

  expect((await request.post("http://127.0.0.1:54321/test/fault", {
    data: { mode: "before-commit" },
  })).ok()).toBeTruthy();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.locator(".error-message")).toContainText("We could not save this draft");
  await expect(page.locator('input[name="id"]')).toHaveValue(id);
  await expect(page.getByLabel("Title")).toHaveValue("Retry this draft");
  await expect(page.getByLabel("Description")).toHaveValue("Keep both fields on retry.");

  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/listings$/);
  await expect(page.getByRole("heading", { name: "Retry this draft" })).toBeVisible();
  await expect(page.getByText("Keep both fields on retry.")).toBeVisible();
});

test("an owned UUID collision recovers without overwriting the listing", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const link = await requestMagicLink(page, request, "owned-collision@example.com");
  await page.goto(link);
  await page.getByRole("link", { name: "Create Canonical Listing" }).click();
    await fillRequiredDraftFields(page, {
        title: "Original title", description: "Original description.",
    });
  const id = await page.locator('input[name="id"]').inputValue();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/listings$/);

  await page.getByRole("link", { name: "Create Canonical Listing" }).click();
    await fillRequiredDraftFields(page, {
        title: "Do not replace the existing title",
        description: "Do not replace the existing description.",
    });
  await page.locator('input[name="id"]').evaluate((input, value) => {
    input.setAttribute("value", value);
  }, id);
  await expect(page.locator('input[name="id"]')).toHaveValue(id);
  expect(
    await page.locator("form").evaluate((form) => {
      return form instanceof HTMLFormElement ? new FormData(form).get("id") : null;
    }),
  ).toBe(id);
  await page.getByRole("button", { name: "Save draft" }).click();

  await expect(page.locator(".error-message")).toContainText("Your changes are still here.");
  await expect(page).toHaveURL(/\/listings\/new$/);
  await expect(page.getByLabel("Title")).toHaveValue("Do not replace the existing title");
  await expect(page.getByLabel("Description")).toHaveValue("Do not replace the existing description.");
  const stored = await (await page.request.get(`/api/listings/${id}`)).json();
  expect(stored.snapshot.fields.title).toBe("Original title");
  expect(stored.snapshot.fields.description).toBe("Original description.");
  expect(stored.snapshot.revision).toBe(1);
});

test("a committed draft appears once after its insert response is lost", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const link = await requestMagicLink(page, request, "lost-response@example.com");
  await page.goto(link);
  await page.getByRole("link", { name: "Create Canonical Listing" }).click();
    await fillRequiredDraftFields(page, {
        title: "Committed before response loss", description: "The first request committed.",
    });
  expect((await request.post("http://127.0.0.1:54321/test/fault", {
    data: { mode: "after-commit" },
  })).ok()).toBeTruthy();

  await page.getByRole("button", { name: "Save draft" }).click();

  await expect(page).toHaveURL(/\/listings$/);
  await expect(page.getByRole("heading", { name: "Committed before response loss" })).toHaveCount(1);
  await expect(page.getByText("The first request committed.")).toBeVisible();
});

test("a changed create retry retains unsaved edits after the successful response is lost", async ({ page, request }) => {
  await page.goto("/");
  const link = await requestMagicLink(page, request, "changed-create-retry@example.com");
  await page.goto(link);
  await page.getByRole("link", { name: "Create Canonical Listing" }).click();
    await fillRequiredDraftFields(page, { title: "Committed original" });
  const id = await page.locator('input[name="id"]').inputValue();
  await page.route("**/api/listings", async (route) => {
    expect((await route.fetch()).status()).toBe(201);
    await route.abort("failed");
  }, { times: 1 });
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.locator(".error-message")).toContainText("We could not save this draft");

  await page.getByLabel("Title").fill("New unsaved title");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.locator(".error-message")).toContainText("Your changes are still here.");
  await expect(page).toHaveURL(/\/listings\/new$/);
  await expect(page.getByLabel("Title")).toHaveValue("New unsaved title");
  await expect(page.locator('input[name="id"]')).toHaveValue(id);
  await expect(page.getByRole("status")).toHaveText("Unsaved changes");

  const savedLink = page.getByRole("link", { name: "Open saved draft" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await savedLink.click();
  await expect(page.getByLabel("Title")).toHaveValue("New unsaved title");
  page.once("dialog", (dialog) => dialog.accept());
  await savedLink.click();
  await expect(page).toHaveURL(`/listings/${id}`);
  await expect(page.getByLabel("Title")).toHaveValue("Committed original");
  await page.getByLabel("Title").fill("Explicitly saved edit");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status")).toHaveText("Draft saved.");
  await page.reload();
  await expect(page.getByLabel("Title")).toHaveValue("Explicitly saved edit");
});

test("a Unicode title within the database character limit appears on the dashboard", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const link = await requestMagicLink(page, request, "unicode-seller@example.com");
  await page.goto(link);
  await page.getByRole("link", { name: "Create Canonical Listing" }).click();
  const title = "🧥".repeat(100);
    await fillRequiredDraftFields(page, { title });
  await page.getByRole("button", { name: "Save draft" }).click();

  await expect(page).toHaveURL(/\/listings$/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
});

test("a dashboard row remains visible when unrelated stored fields are invalid", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const link = await requestMagicLink(page, request, "narrow-row@example.com");
  await page.goto(link);
  await page.getByRole("link", { name: "Create Canonical Listing" }).click();
    await fillRequiredDraftFields(page, { title: "Visible despite unrelated data" });
  expect((await request.post("http://127.0.0.1:54321/test/fault", {
    data: { mode: "invalid-unrelated" },
  })).ok()).toBeTruthy();
  await page.getByRole("button", { name: "Save draft" }).click();

  await expect(page).toHaveURL(/\/listings$/);
  await expect(page.getByRole("heading", { name: "Visible despite unrelated data" })).toBeVisible();
});

test("a signed-out visitor cannot open the draft form", async ({ page }) => {
  await page.goto("/listings/new");
  await expect(page).toHaveURL("/");
});
