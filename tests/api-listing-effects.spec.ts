import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { draftIdSchema, sellerSchema, type DraftFields, type DraftSnapshot } from "@cents/contracts";
import {
  InvalidListingData, Listings, ListingReadUnavailable, makeListings,
} from "../apps/api/src/listings.js";

const sellerA = sellerSchema.parse({ id: "11111111-1111-4111-8111-111111111111", email: "a@example.com" });
const sellerB = sellerSchema.parse({ id: "22222222-2222-4222-8222-222222222222", email: "b@example.com" });
const listingId = draftIdSchema.parse("33333333-3333-4333-8333-333333333333");
const listingIdB = draftIdSchema.parse("44444444-4444-4444-8444-444444444444");
const baseFields: DraftFields = {
    title: "Stored title",
    description: "Stored description",
    garment_type: "shirt",
    size_system: "UK",
    size_label: "M",
    condition: "Good",
    brand: "Cents sample",
    price_usd_cents: 125,
    package_size: null,
};
const saveError = { kind: "error", message: "We could not save this draft. Try again." };

function row(sellerId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: listingId,
    seller_id: sellerId,
    ...baseFields,
    revision: 1,
    created_at: "2026-01-02T03:04:05.000Z",
    updated_at: "2026-01-02T03:04:05.000Z",
    ...overrides,
  };
}

function listingsFor(seller: typeof sellerA, responder: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const client = createClient("http://supabase.test", "test-anon-key", {
    global: { fetch: (input, init) => Promise.resolve(responder(new URL(String(input)), init ?? {})) },
  });
  return makeListings({ client, seller });
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "content-range": "0-0/1" },
  });
}

test("listing service uses the real SDK query builder and keeps its read projections", async () => {
  const requests: URL[] = [];
  const listings = listingsFor(sellerA, (url) => {
    requests.push(url);
    return response([
      row(sellerA.id),
      row(sellerA.id, { title: 42 }),
      row(sellerB.id, { id: "44444444-4444-4444-8444-444444444444" }),
      row(sellerA.id, { id: "55555555-5555-4555-8555-555555555555", title: "Second" }),
    ]);
  });

  const listingEffect = listings.list();
  expect(requests).toHaveLength(0);
  expect(await Effect.runPromise(listingEffect)).toEqual([
    {
      id: listingId,
      title: "Stored title",
      description: baseFields.description,
      garment_type: baseFields.garment_type,
      size_system: baseFields.size_system,
      size_label: baseFields.size_label,
      price_usd_cents: baseFields.price_usd_cents,
      coverPhotoUrl: null,
    },
    {
      id: "55555555-5555-4555-8555-555555555555",
      title: "Second",
      description: baseFields.description,
      garment_type: baseFields.garment_type,
      size_system: baseFields.size_system,
      size_label: baseFields.size_label,
      price_usd_cents: baseFields.price_usd_cents,
      coverPhotoUrl: null,
    },
  ]);
  expect(requests).toHaveLength(1);
  expect(requests[0].searchParams.get("select")).toBe(
    "id,seller_id,title,description,garment_type,size_system,size_label,price_usd_cents",
  );
  expect(requests[0].searchParams.get("order")).toBe("created_at.desc");
  expect(requests[0].searchParams.has("seller_id")).toBe(false);

  const detail = listingsFor(sellerA, (url) => {
    requests.push(url);
    return response(row(sellerA.id));
  });
    expect(await Effect.runPromise(detail.get(listingId))).toMatchObject({
        id: listingId, revision: 1, fields: baseFields,
    });
  const detailUrl = requests[1];
  expect(detailUrl.searchParams.get("id")).toBe(`eq.${listingId}`);
  expect(detailUrl.searchParams.get("seller_id")).toBe(`eq.${sellerA.id}`);
  expect(detailUrl.searchParams.get("select")).toContain("revision,created_at,updated_at");
});

test("listing service types returned failures and preserves query defects", async () => {
  const unavailable = listingsFor(sellerA, () => response({ code: "XX000", message: "database failed" }, 400));
  const collectionError = await Effect.runPromise(Effect.catchTag(unavailable.list(), "ListingReadUnavailable", (error) => Effect.succeed(error)));
  if (!(collectionError instanceof ListingReadUnavailable)) throw new Error("Expected collection unavailable failure.");
  expect(collectionError.operation).toBe("collection");
  const detailError = await Effect.runPromise(Effect.catchTag(unavailable.get(listingId), "ListingReadUnavailable", (error) => Effect.succeed(error)));
  if (!(detailError instanceof ListingReadUnavailable)) throw new Error("Expected detail unavailable failure.");
  expect(detailError.operation).toBe("detail");

  const malformedCollection = listingsFor(sellerA, () => response({ not: "an array" }));
  const malformedResult = await Effect.runPromise(Effect.catchTag(malformedCollection.list(), "InvalidListingData", (error) => Effect.succeed(error)));
  if (!(malformedResult instanceof InvalidListingData)) throw new Error("Expected invalid collection data failure.");
  expect(malformedResult.operation).toBe("collection");

  const malformedDetail = listingsFor(sellerA, () => response(row(sellerA.id, { revision: 0 })));
  const invalidResult = await Effect.runPromise(Effect.catchTag(malformedDetail.get(listingId), "InvalidListingData", (error) => Effect.succeed(error)));
  if (!(invalidResult instanceof InvalidListingData)) throw new Error("Expected invalid detail data failure.");
  expect(invalidResult.operation).toBe("detail");

  const notFound = listingsFor(sellerA, () => response(null, 200));
  expect(await Effect.runPromise(notFound.get(listingId))).toBeNull();
  let requests = 0;
  const invalidId = listingsFor(sellerA, () => {
    requests += 1;
    return response(null);
  });
  expect(await Effect.runPromise(invalidId.get("not-a-uuid"))).toBeNull();
  expect(requests).toBe(0);

  const sentinel = new Error("query construction failed");
  const client = createClient("http://supabase.test", "test-anon-key");
  const throwingClient = new Proxy(client, {
    get(target, property, receiver) {
      if (property === "from") throw sentinel;
      return Reflect.get(target, property, receiver);
    },
  });
  const defect = makeListings({ client: throwingClient, seller: sellerA });
  await expect(Effect.runPromise(defect.list())).rejects.toBe(sentinel);
  await expect(Effect.runPromise(defect.create({ id: listingId, fields: baseFields }))).rejects.toBe(sentinel);
  await expect(Effect.runPromise(defect.save({ id: listingId, fields: baseFields }))).rejects.toBe(sentinel);

  const rejectedMutation = new Error("sdk promise rejected");
  const rejectingClient = new Proxy(client, {
    get(target, property, receiver) {
      if (property === "from") {
        return () => ({
          insert: () => Promise.reject(rejectedMutation),
          update: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: () => Promise.reject(rejectedMutation),
                }),
              }),
            }),
          }),
        });
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const rejected = makeListings({ client: rejectingClient, seller: sellerA });
  await expect(Effect.runPromise(rejected.create({ id: listingId, fields: baseFields }))).rejects.toBe(rejectedMutation);
  await expect(Effect.runPromise(rejected.save({ id: listingId, fields: baseFields }))).rejects.toBe(rejectedMutation);
});

test("listing service create builds real SDK inserts and handles recovery outcomes", async () => {
  const requests: Array<{ method: string; url: URL; body: unknown }> = [];
  const created = listingsFor(sellerA, (url, init) => {
    requests.push({ method: init.method ?? "GET", url, body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response(null, { status: 201 });
  });

  const createEffect = created.create({ id: listingId, fields: baseFields });
  expect(requests).toHaveLength(0);
  expect(await Effect.runPromise(createEffect)).toEqual({ kind: "created" });
  expect(requests).toHaveLength(1);
  expect(requests[0].method).toBe("POST");
  expect(requests[0].body).toEqual({ id: listingId, ...baseFields });

  const recoveryUrls: URL[] = [];
  const createWithRecovery = (recoveryResponse: () => Response) => listingsFor(sellerA, (url, init) => {
    if (init.method === "POST") return response({ code: "23505", message: "duplicate" }, 409);
    recoveryUrls.push(url);
    return recoveryResponse();
  });

  expect(await Effect.runPromise(
    createWithRecovery(() => response(row(sellerA.id))).create({ id: listingId, fields: baseFields }),
  )).toEqual({ kind: "created" });
  expect(recoveryUrls[0].searchParams.get("id")).toBe(`eq.${listingId}`);
  expect(recoveryUrls[0].searchParams.get("seller_id")).toBe(`eq.${sellerA.id}`);

  expect(await Effect.runPromise(
    createWithRecovery(() => response(row(sellerA.id, { price_usd_cents: 999 })))
      .create({ id: listingId, fields: baseFields }),
  )).toEqual({ kind: "conflict" });

  expect(await Effect.runPromise(
    createWithRecovery(() => response(row(sellerA.id, { revision: 2 })))
      .create({ id: listingId, fields: baseFields }),
  )).toEqual({ kind: "conflict" });

  expect(await Effect.runPromise(
    createWithRecovery(() => response(null, 200)).create({ id: listingId, fields: baseFields }),
  )).toEqual(saveError);

  const recoveryUnavailable = await Effect.runPromise(Effect.catchTag(
    createWithRecovery(() => response({ code: "XX000", message: "read failed" }, 400))
      .create({ id: listingId, fields: baseFields }),
    "ListingReadUnavailable",
    (error) => Effect.succeed(error),
  ));
  if (!(recoveryUnavailable instanceof ListingReadUnavailable)) {
    throw new Error("Expected create recovery unavailable failure.");
  }
  expect(recoveryUnavailable.operation).toBe("detail");

  const recoveryMalformed = await Effect.runPromise(Effect.catchTag(
    createWithRecovery(() => response(row(sellerA.id, { revision: 0 })))
      .create({ id: listingId, fields: baseFields }),
    "InvalidListingData",
    (error) => Effect.succeed(error),
  ));
  if (!(recoveryMalformed instanceof InvalidListingData)) {
    throw new Error("Expected create recovery invalid data failure.");
  }
  expect(recoveryMalformed.operation).toBe("detail");
});

test("listing service save builds real SDK updates and handles recovery outcomes", async () => {
    const updatedFields: DraftFields = {
        ...baseFields, title: "Updated title", price_usd_cents: 250, package_size: "l",
    };
  const requests: Array<{ method: string; url: URL; body: unknown }> = [];
  const saved = listingsFor(sellerA, (url, init) => {
    requests.push({ method: init.method ?? "GET", url, body: init.body ? JSON.parse(String(init.body)) : null });
    return response(row(sellerA.id, { ...updatedFields, revision: 2 }));
  });

  const saveEffect = saved.save({ id: listingId, fields: updatedFields });
  expect(requests).toHaveLength(0);
  expect(await Effect.runPromise(saveEffect)).toEqual({
    kind: "saved",
    snapshot: {
      id: listingId,
      fields: updatedFields,
      revision: 2,
      createdAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-01-02T03:04:05.000Z",
    },
  });
  expect(requests).toHaveLength(1);
  expect(requests[0].method).toBe("PATCH");
  expect(requests[0].body).toEqual(updatedFields);
  expect(requests[0].url.searchParams.get("id")).toBe(`eq.${listingId}`);
  expect(requests[0].url.searchParams.get("seller_id")).toBe(`eq.${sellerA.id}`);
  expect(requests[0].url.searchParams.get("select")).toContain("revision,created_at,updated_at");

  const missing = listingsFor(sellerA, () => response(null, 200));
  expect(await Effect.runPromise(missing.save({ id: listingId, fields: updatedFields }))).toEqual({ kind: "missing" });

  const malformedReturned = listingsFor(sellerA, () => response(row(sellerA.id, { revision: 0 })));
  const invalidReturned = await Effect.runPromise(Effect.catchTag(
    malformedReturned.save({ id: listingId, fields: updatedFields }),
    "InvalidListingData",
    (error) => Effect.succeed(error),
  ));
  if (!(invalidReturned instanceof InvalidListingData)) {
    throw new Error("Expected save invalid data failure.");
  }
  expect(invalidReturned.operation).toBe("detail");

  const saveWithRecovery = (recoveryResponse: () => Response) => listingsFor(sellerA, (_url, init) => {
    if (init.method === "PATCH") return response({ code: "XX000", message: "update failed" }, 503);
    return recoveryResponse();
  });

  expect(await Effect.runPromise(
    saveWithRecovery(() => response(row(sellerA.id, { ...updatedFields, revision: 3 })))
      .save({ id: listingId, fields: updatedFields }),
  )).toMatchObject({ kind: "saved", snapshot: { id: listingId, fields: updatedFields, revision: 3 } });

  expect(await Effect.runPromise(
    saveWithRecovery(() => response(row(sellerA.id, { title: "Different title", revision: 3 })))
      .save({ id: listingId, fields: updatedFields }),
  )).toEqual(saveError);

  expect(await Effect.runPromise(
    saveWithRecovery(() => response(null, 200)).save({ id: listingId, fields: updatedFields }),
  )).toEqual(saveError);

  const recoveryUnavailable = await Effect.runPromise(Effect.catchTag(
    saveWithRecovery(() => response({ code: "XX000", message: "read failed" }, 400))
      .save({ id: listingId, fields: updatedFields }),
    "ListingReadUnavailable",
    (error) => Effect.succeed(error),
  ));
  if (!(recoveryUnavailable instanceof ListingReadUnavailable)) {
    throw new Error("Expected save recovery unavailable failure.");
  }
  expect(recoveryUnavailable.operation).toBe("detail");

  const recoveryMalformed = await Effect.runPromise(Effect.catchTag(
    saveWithRecovery(() => response(row(sellerA.id, { revision: 0 })))
      .save({ id: listingId, fields: updatedFields }),
    "InvalidListingData",
    (error) => Effect.succeed(error),
  ));
  if (!(recoveryMalformed instanceof InvalidListingData)) {
    throw new Error("Expected save recovery invalid data failure.");
  }
  expect(recoveryMalformed.operation).toBe("detail");
});

test("concurrent listing capabilities keep collection and detail reads with their sellers", async () => {
  const calls: Array<{ owner: string; url: URL; release: () => void }> = [];
  let arrivals = 0;
  const arrivalSignals = new Map<number, () => void>();
  const waitForArrivals = (count: number) => new Promise<void>((resolve) => arrivalSignals.set(count, resolve));
  const bothCollectionsArrived = waitForArrivals(2);
  const bothDetailsArrived = waitForArrivals(4);
  const makeService = (seller: typeof sellerA, index: number) => listingsFor(seller, (url) => new Promise<Response>((resolve) => {
    const detail = url.searchParams.has("id");
    const id = index === 0 ? listingId : listingIdB;
    const title = index === 0 ? "Seller A listing" : "Seller B listing";
    calls.push({
      owner: seller.id,
      url,
      release: () => resolve(response(detail
        ? row(seller.id, { id, title })
        : [row(seller.id, { id, title })])),
    });
    arrivalSignals.get(++arrivals)?.();
  }));
  const serviceA = makeService(sellerA, 0);
  const serviceB = makeService(sellerB, 1);
  const collectionProgram = Effect.gen(function* () {
    const listings = yield* Listings;
    return yield* listings.list();
  });
  const detailProgram = (id: string) => Effect.gen(function* () {
    const listings = yield* Listings;
    return yield* listings.get(id);
  });
  let collectionASettled = false;
  let detailASettled = false;
  const collectionA = Effect.runPromise(Effect.provideService(collectionProgram, Listings, serviceA))
    .then((value) => { collectionASettled = true; return value; });
  const collectionB = Effect.runPromise(Effect.provideService(collectionProgram, Listings, serviceB));
  await bothCollectionsArrived;
  calls[1].release();
  expect(await collectionB).toEqual([{
    id: listingIdB,
    title: "Seller B listing",
    description: baseFields.description,
    garment_type: baseFields.garment_type,
    size_system: baseFields.size_system,
    size_label: baseFields.size_label,
    price_usd_cents: baseFields.price_usd_cents,
    coverPhotoUrl: null,
  }]);
  expect(collectionASettled).toBe(false);
  calls[0].release();
  expect(await collectionA).toEqual([{
    id: listingId,
    title: "Seller A listing",
    description: baseFields.description,
    garment_type: baseFields.garment_type,
    size_system: baseFields.size_system,
    size_label: baseFields.size_label,
    price_usd_cents: baseFields.price_usd_cents,
    coverPhotoUrl: null,
  }]);

  const detailA = Effect.runPromise(Effect.provideService(detailProgram(listingId), Listings, serviceA))
    .then((value) => { detailASettled = true; return value; });
  const detailB = Effect.runPromise(Effect.provideService(detailProgram(listingIdB), Listings, serviceB));
  await bothDetailsArrived;
  calls[3].release();
  expect(await detailB).toMatchObject({ id: listingIdB, fields: { title: "Seller B listing" } });
  expect(detailASettled).toBe(false);
  calls[2].release();
  expect(await detailA).toMatchObject({ id: listingId, fields: { title: "Seller A listing" } });
  expect(calls.map(({ owner, url }) => [owner, url.searchParams.get("seller_id")])).toEqual([
    [sellerA.id, null], [sellerB.id, null],
    [sellerA.id, `eq.${sellerA.id}`], [sellerB.id, `eq.${sellerB.id}`],
  ]);
});

test("concurrent listing capabilities keep create and save writes with their sellers", async () => {
  const calls: Array<{ owner: string; method: string; url: URL; release: () => void }> = [];
  let arrivals = 0;
  const arrivalSignals = new Map<number, () => void>();
  const waitForArrivals = (count: number) => new Promise<void>((resolve) => arrivalSignals.set(count, resolve));
  const bothCreatesArrived = waitForArrivals(2);
  const bothSavesArrived = waitForArrivals(4);
  const makeService = (seller: typeof sellerA, id: string, title: string) => listingsFor(
    seller,
    (url, init) => new Promise<Response>((resolve) => {
      const method = init.method ?? "GET";
      calls.push({
        owner: seller.id,
        method,
        url,
        release: () => resolve(method === "POST"
          ? new Response(null, { status: 201 })
          : response(row(seller.id, { id, title, revision: 2 }))),
      });
      arrivalSignals.get(++arrivals)?.();
    }),
  );
  const serviceA = makeService(sellerA, listingId, "Seller A saved");
  const serviceB = makeService(sellerB, listingIdB, "Seller B saved");
  const createProgram = (id: DraftSnapshot["id"], title: string) => Effect.gen(function* () {
    const listings = yield* Listings;
    return yield* listings.create({ id, fields: { ...baseFields, title } });
  });
  const saveProgram = (id: DraftSnapshot["id"], title: string) => Effect.gen(function* () {
    const listings = yield* Listings;
    return yield* listings.save({ id, fields: { ...baseFields, title } });
  });

  let createASettled = false;
  let saveASettled = false;
  const createA = Effect.runPromise(Effect.provideService(createProgram(listingId, "Seller A created"), Listings, serviceA))
    .then((value) => { createASettled = true; return value; });
  const createB = Effect.runPromise(Effect.provideService(createProgram(listingIdB, "Seller B created"), Listings, serviceB));
  await bothCreatesArrived;
  calls[1].release();
  expect(await createB).toEqual({ kind: "created" });
  expect(createASettled).toBe(false);
  calls[0].release();
  expect(await createA).toEqual({ kind: "created" });

  const saveA = Effect.runPromise(Effect.provideService(saveProgram(listingId, "Seller A saved"), Listings, serviceA))
    .then((value) => { saveASettled = true; return value; });
  const saveB = Effect.runPromise(Effect.provideService(saveProgram(listingIdB, "Seller B saved"), Listings, serviceB));
  await bothSavesArrived;
  calls[3].release();
  expect(await saveB).toMatchObject({ kind: "saved", snapshot: { id: listingIdB, fields: { title: "Seller B saved" } } });
  expect(saveASettled).toBe(false);
  calls[2].release();
  expect(await saveA).toMatchObject({ kind: "saved", snapshot: { id: listingId, fields: { title: "Seller A saved" } } });
  expect(calls.map(({ owner, method, url }) => [owner, method, url.searchParams.get("seller_id")])).toEqual([
    [sellerA.id, "POST", null], [sellerB.id, "POST", null],
    [sellerA.id, "PATCH", `eq.${sellerA.id}`], [sellerB.id, "PATCH", `eq.${sellerB.id}`],
  ]);
});
