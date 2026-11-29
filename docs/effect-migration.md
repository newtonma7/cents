# Effect migration

## Finished backend boundary

`apps/api` uses Effect 4.1.3 for request-scoped domain services, typed failure mapping, configuration parsing, and Node HTTP server lifecycle. Express still owns HTTP transport, security headers, Origin/JSON enforcement, cookie framing, and final error serialization.

### Listings service (`apps/api/src/listings.ts`, `apps/api/src/listing-routes.ts`)

`Listings` is a `Context.Service` exposing `list()`, `get(id)`, `create(input)`, and `save(input)`. `makeListings(session)` binds a fresh service to the authenticated request's Supabase client and Seller with no shared mutable session state.

- All SDK queries are lazy `Effect.promise(() => ...)` operations with no automatic write retries.
- `ListingReadUnavailable` represents a returned query error on collection or detail/recovery reads and maps to the existing operation-specific 503 messages.
- `InvalidListingData` represents malformed stored or returned listing data and maps to the existing generic 500 path. Thrown or rejected SDK calls remain Effect defects and also reach the generic 500 path.
- `get`, `create` recovery, and `save` recovery share one internal owner-scoped snapshot Effect. Create retries acknowledge an existing UUID only at revision 1 with matching fields (otherwise 409); edit saves are last-save-wins and recover matching fields regardless of revision.

### Authentication service (`apps/api/src/auth.ts`, `apps/api/src/app.ts`)

`Auth` is a `Context.Service` exposing `requireSession()`, `signInWithPassword(credentials)`, `updatePassword(password)`, `signOut()`, `sendMagicLink(email)`, and `confirmEmail(proof)`. `makeAuth(client, config)` captures a per-request Supabase client created by `requestClient(req, res, config)`.

- Returned provider errors and session checks map to exhaustive `Data.TaggedError` failures (`Unauthenticated`, `InvalidCredentials`, `SessionExpired`, `WeakPassword`, `ReauthenticationRequired`, `InvalidEmailProof`, `InvalidSellerData`, `AuthUnavailable`).
- `authFailureToError` and `runAuth` map typed failures to exact HTTP statuses and public messages while keeping `InvalidSellerData` and unexpected throws on the generic 500 path.
- `listing-routes.ts` authenticates through `Auth` before invalid-UUID 404 checks and 422 payload validation, then runs `Listings` with the authenticated session.

### Configuration and Node lifecycle (`apps/api/src/config.ts`, `apps/api/src/main.ts`)

- `readConfig(env)` lazily validates environment variables with the existing Zod schemas and returns `Effect.Effect<ApiConfig, InvalidApiConfig>` without including configuration values in error messages.
- `main.ts` uses `Effect.scoped`, `Effect.acquireRelease`, and `Effect.callback` to bind the HTTP server (`maxHeaderSize: 16 * 1024`, `requestTimeout = 30_000`, `headersTimeout = 20_000`), fail cleanly on `InvalidApiConfig` or `ServerListenError` with exit code 1, and drain connections on `SIGINT`/`SIGTERM` with a 5-second `closeAllConnections()` fallback and exit code 0.

## Intentional non-Effect adapters and excluded work

These boundaries stay plain TypeScript/Express rather than adding mechanical wrappers:

- `requestClient(req, res, config)` in `apps/api/src/auth.ts`: synchronous Express cookie adapter for `@supabase/ssr` (HttpOnly, host-only, `SameSite=Lax`, `Path=/`, `Secure` on HTTPS).
- `apps/api/src/provider-fetch.ts`: standard Web `fetch` adapter required by `@supabase/ssr`.
- `apps/api/src/errors.ts`: `HttpError` for the Express error handler bridge.
- Express middleware, input parsing, and safe `X-Request-Id` 500 serialization in `apps/api/src/app.ts` and `apps/api/src/listing-routes.ts`.
- Existing Zod schemas in `@cents/contracts` and `apps/api/src/config.ts`.
- Excluded: `@effect/platform-node`, a global Effect runtime, frontend Effect adoption, hosted Supabase RLS/rotation checks, and public ingress/deployment checks.

## Verification gates

Run `npm run typecheck`, `npm run lint`, `npm run test:api`, `npm test`, `npm run test:production`, `npm audit`, and `npm audit --omit=dev` sequentially against the local fixture. These local gates do not prove hosted Supabase RLS or provider refresh-token rotation behavior.
