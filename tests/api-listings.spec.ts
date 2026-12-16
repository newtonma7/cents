import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { DraftInput } from "@cents/contracts";
import {
    apiOrigin, apiSignIn, fixtureOrigin, mutationHeaders, validDraftInput,
} from "./support/api";

test("create retries acknowledge only matching fields at the original revision", async ({ request }) => {
  await apiSignIn(request);
  const id = randomUUID();
  const fields = { ...validDraftInput, title: "Original draft", price_usd: "0.29" };
    const create = (input: DraftInput = fields) =>
        request.post(apiOrigin + "/api/listings", {
            headers: mutationHeaders, data: { id, fields: input },
        });
  expect((await create()).status()).toBe(201);
    const normalizedRetry = await create({
        ...fields, title: "  Original draft  ", price_usd: "00.29", package_size: "",
    });
    expect(normalizedRetry.status()).toBe(201);
  const mismatch = await create({ ...fields, price_usd: "0.30" });
  expect(mismatch.status()).toBe(409);
  expect(await mismatch.json()).toEqual({ kind: "conflict" });
    const packageMismatch = await create({ ...fields, package_size: "s" });
    expect(packageMismatch.status()).toBe(409);
    expect(await packageMismatch.json()).toEqual({ kind: "conflict" });
  const endpoint = apiOrigin + "/api/listings/" + id;
  const initial = await (await request.get(endpoint)).json();
  expect(initial.snapshot.revision).toBe(1);
  expect(initial.snapshot.fields.price_usd_cents).toBe(29);
  const edit = (input: typeof fields) => request.put(endpoint, {
    headers: mutationHeaders, data: { fields: input },
  });
  const firstSave = await edit({ ...fields, title: "Saved once" });
  expect(firstSave.status()).toBe(200);
  expect((await firstSave.json()).snapshot.revision).toBe(2);
  const retry = await edit({ ...fields, title: "Saved once" });
  expect(retry.status()).toBe(200);
  expect((await retry.json()).snapshot.revision).toBe(3);
  const later = await create();
  expect(later.status()).toBe(409);
  expect(await later.json()).toEqual({ kind: "conflict" });
  const matchingCurrent = await create({ ...fields, title: "Saved once" });
  expect(matchingCurrent.status()).toBe(409);
  expect(await matchingCurrent.json()).toEqual({ kind: "conflict" });
  const current = (await (await request.get(endpoint)).json()).snapshot;
  expect(current.revision).toBe(3);
  expect(current.fields.title).toBe("Saved once");
});

test("independent Express serves owned DTOs and recovers matching saves regardless of revision", async ({ request }) => {
  expect((await request.get(apiOrigin + "/healthz")).status()).toBe(200);
  expect((await request.get(apiOrigin + "/api/listings")).status()).toBe(401);
  const email = await apiSignIn(request);
  const session = await request.get(apiOrigin + "/api/session");
  expect(await session.json()).toEqual({ seller: { id: expect.any(String), email } });
  const id = randomUUID();
  const fields = { ...validDraftInput, title: "Owned draft", price_usd: "0.29" };
  expect((await request.post(apiOrigin + "/api/listings", { headers: mutationHeaders, data: { id, fields } })).status()).toBe(201);
  const initial = await (await request.get(apiOrigin + "/api/listings/" + id)).json();
  expect(initial.snapshot.fields.price_usd_cents).toBe(29);
  expect(initial.snapshot.revision).toBe(1);
  const endpoint = apiOrigin + "/api/listings/" + id;
  const saved = await request.put(endpoint, { headers: mutationHeaders, data: { fields: { ...fields, title: "Changed" } } });
  expect(saved.status()).toBe(200);
  expect((await saved.json()).snapshot.revision).toBe(2);
  const retry = await request.put(endpoint, { headers: mutationHeaders, data: { fields: { ...fields, title: "Changed" } } });
  expect(retry.status()).toBe(200);
  const committed = (await retry.json()).snapshot;
  expect(committed.revision).toBe(3);
  expect((await request.post(fixtureOrigin + "/test/fault", { data: { mode: "before-commit" } })).status()).toBe(200);
  const recovered = await request.put(endpoint, { headers: mutationHeaders, data: { fields: { ...fields, title: "Changed" } } });
  expect(recovered.status()).toBe(200);
  expect((await recovered.json()).snapshot).toEqual(committed);
  expect((await request.post(fixtureOrigin + "/test/fault", { data: { mode: "before-commit" } })).status()).toBe(200);
  const failed = await request.put(endpoint, { headers: mutationHeaders, data: { fields: { ...fields, title: "Not persisted" } } });
  expect(failed.status()).toBe(503);
  expect((await failed.json()).kind).toBe("error");
  expect((await (await request.get(endpoint)).json()).snapshot).toEqual(committed);
  const dashboard = await (await request.get(apiOrigin + "/api/listings")).json();
  expect(dashboard).toEqual({
    listings: [{
      id,
      title: "Changed",
      description: validDraftInput.description,
      garment_type: validDraftInput.garment_type,
      size_system: validDraftInput.size_system,
      size_label: validDraftInput.size_label,
      price_usd_cents: 29,
      coverPhotoUrl: null,
    }],
  });
});

test("listing writes validate fields and round-trip optional package size", async ({ request }) => {
    await apiSignIn(request);
    const id = randomUUID();
    const collection = apiOrigin + "/api/listings";
    const endpoint = `${collection}/${id}`;
    const invalidInputs = [
        { ...validDraftInput, price_usd: "1.234" },
        { ...validDraftInput, size_label: "12" },
        { ...validDraftInput, package_size: "S" },
        { ...validDraftInput, package_size: null },
    ];
    for (const fields of invalidInputs) {
        const response = await request.post(collection, {
            headers: mutationHeaders, data: { id, fields },
        });
        expect(response.status(), JSON.stringify(fields)).toBe(422);
    }
    expect((await request.get(endpoint)).status()).toBe(404);

    const created = await request.post(collection, {
        headers: mutationHeaders, data: { id, fields: { ...validDraftInput, package_size: "xxs" } },
    });
    expect(created.status()).toBe(201);
    const initial = (await (await request.get(endpoint)).json()).snapshot;
    expect(initial.fields).toMatchObject({ size_label: "M", package_size: "xxs" });
    for (const fields of invalidInputs) {
        const response = await request.put(endpoint, { headers: mutationHeaders, data: { fields } });
        expect(response.status(), JSON.stringify(fields)).toBe(422);
    }
    expect((await (await request.get(endpoint)).json()).snapshot).toEqual(initial);

    const cleared = await request.put(endpoint, {
        headers: mutationHeaders, data: { fields: validDraftInput },
    });
    expect(cleared.status()).toBe(200);
    const { snapshot } = await cleared.json();
    expect(snapshot).toMatchObject({ revision: 2, fields: { size_label: "M", package_size: null } });
    expect((await (await request.get(endpoint)).json()).snapshot).toEqual(snapshot);
});

test("create failure recovery preserves HTTP status and error contracts", async ({ request }) => {
  await apiSignIn(request);
  const fields = { ...validDraftInput, title: "Recovered draft", price_usd: "0.29" };
  const create = (id: string) => request.post(apiOrigin + "/api/listings", {
    headers: mutationHeaders, data: { id, fields },
  });

  const beforeCommitId = randomUUID();
  expect((await request.post(fixtureOrigin + "/test/fault", { data: { mode: "before-commit" } })).status()).toBe(200);
  const beforeCommit = await create(beforeCommitId);
  expect(beforeCommit.status()).toBe(503);
  expect(await beforeCommit.json()).toEqual({ kind: "error", message: "We could not save this draft. Try again." });
  expect((await request.get(apiOrigin + "/api/listings/" + beforeCommitId)).status()).toBe(404);

  const afterCommitId = randomUUID();
  expect((await request.post(fixtureOrigin + "/test/fault", { data: { mode: "after-commit" } })).status()).toBe(200);
  const afterCommit = await create(afterCommitId);
  expect(afterCommit.status()).toBe(201);
  expect(await afterCommit.json()).toEqual({ kind: "created" });
  expect((await (await request.get(apiOrigin + "/api/listings/" + afterCommitId)).json()).snapshot.revision).toBe(1);

  const unreadableId = randomUUID();
  expect((await request.post(fixtureOrigin + "/test/fault", { data: { mode: "after-commit" } })).status()).toBe(200);
  expect((await request.post(fixtureOrigin + "/test/fault", { data: { mode: "read-failure", count: 1 } })).status()).toBe(200);
  const unreadable = await create(unreadableId);
  expect(unreadable.status()).toBe(503);
  expect(await unreadable.json()).toEqual({ kind: "error", message: "Could not load this draft." });
  expect((await (await request.get(apiOrigin + "/api/listings/" + unreadableId)).json()).snapshot.revision).toBe(1);
});
