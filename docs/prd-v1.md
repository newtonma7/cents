# Cents V1 Product Requirements Document (PRD)

**Status:** Draft
**Target audience:** Single-Seller personal and early-beta use (free; no billing or teams)
**Core V1 outcome:** A Seller drafts one Canonical Listing with photos in Cents and publishes it end-to-end to both **Depop** and **Facebook Marketplace** through their **Paired Browser**.

---

## 1. Problem Statement

Clothing resellers who sell across multiple marketplaces manually re-enter the same garment details and re-upload the same photos on every platform. Existing cross-listing tools often require handing over marketplace passwords or rely on brittle server-side scraping that puts Seller accounts at risk.

Cents solves this by letting a Seller prepare one **Canonical Listing** in a single place, then execute a **Publish Run** inside a **Paired Browser** they control—using their own **Marketplace Sessions** on Depop and Facebook Marketplace without Cents ever storing marketplace passwords or session cookies.

---

## 2. Domain Language

This PRD uses the following canonical vocabulary:

- **Seller:** A person with a Cents account who publishes clothing through marketplace accounts they control.
- **Canonical Listing:** A Seller-owned, marketplace-neutral description of one physical apparel item (structured fields + ordered photos).
- **Marketplace Listing:** The representation of a Canonical Listing prepared for or published on one marketplace (e.g., Depop or Facebook Marketplace), including its external URL/ID and publish status.
- **Paired Browser:** The one Seller-controlled Chrome profile currently authorized to retrieve a selected Canonical Listing for a Publish Run.
- **Marketplace Session:** A marketplace's authenticated state inside a Paired Browser, owned and maintained by the Seller rather than Cents.
- **Publish Run:** A Seller-initiated attempt to publish one Canonical Listing to one or more selected marketplaces.

---

## 3. V1 Goals & Non-Goals

### Goals
1. **Complete Canonical Listing authoring with photos:** Sellers can upload, reorder, and delete photos on a Canonical Listing, stored in object storage.
2. **Secure Paired Browser connection:** Sellers can pair one Chrome profile to their Cents account, inspect its connection state, and revoke or replace it at any time.
3. **End-to-end automated publishing to Depop and Facebook Marketplace:** A Seller can trigger a single Publish Run for one Canonical Listing targeting Depop, Facebook Marketplace, or both. The Paired Browser prefills the listing form, attaches photos, and submits the listing automatically.
4. **Safe human-in-the-loop fallback:** If a marketplace blocks automation (expired Marketplace Session, missing/unmapped required field, changed page structure, or CAPTCHA / verification challenge), the Publish Run pauses cleanly and hands control to the Seller in that tab without losing progress.
5. **Auditable Marketplace Listing tracking:** After a Publish Run completes, Cents records the resulting Marketplace Listing status and external listing URL/ID (when observable) per marketplace so the Seller knows what is live and avoids accidental duplicate publishing.
6. **Minimal, functional frontend:** Keep the Next.js UI clean, accessible, and consistent with the minimal brutalist aesthetic in [`apps/web/AGENTS.md`](../apps/web/AGENTS.md) using shadcn (`@/components/ui/*`, built on `@base-ui/react` + Tailwind v4) for interactive controls without spending V1 on a full app-wide visual overhaul.

### Non-Goals (Deferred to V2+)
- **Additional marketplaces** (eBay, Poshmark, Grailed, Mercari, Vinted).
- **Full Marketplace Overrides UI** (custom per-marketplace titles, descriptions, prices, or deep taxonomy editors).
- **AI-assisted draft generation** (generating titles, descriptions, or attributes from photos).
- **Automatic delisting / sold-status updates** across marketplaces when an item sells.
- **Inventory analytics, offers/messaging, or bulk multi-listing Publish Runs** (V1 focuses on publishing one Canonical Listing at a time).
- **Multi-seat teams, roles, or paid subscriptions / billing.**
- **Full visual/brand redesign** beyond minimal functional UI.
- **Storing marketplace credentials or server-side marketplace automation.**

---

## 4. Current Baseline (Already Built)

The repository already provides the foundation for V1:
- **Contracts (`packages/contracts`):** Zod schemas for Seller session, auth, and Canonical Listing text fields (`title`, `description`, `garment_type`, `size_system`, `size_label`, `condition`, `brand`, `price_usd_cents`, optional `package_size`) with strict validation and revision tracking.
- **API (`apps/api`):** Express 5 + Effect 4.1.3 + Supabase Auth/DB with magic-link + PKCE signup/login, password login and password updates, and owner-scoped Canonical Listing list/get/create/save with last-save-wins semantics and create-retry recovery.
- **Web (`apps/web`):** Next.js 16 + React 19 with Tailwind v4 and shadcn (`base-nova` style on `@base-ui/react`, `lucide-react`) configured in `apps/web/components.json` (`button` and `dialog` installed); minimal brutalist landing page at `/` plus routes for `/login`, `/check-email`, `/account/password`, `/listings`, `/listings/new`, and `/listings/[id]`.
- **Database (`supabase/migrations/`):** Schema for Seller-owned Canonical Listings (note: `20261130000000_require_listing_fields.sql` must be applied to any target Supabase project before V1 rollout).

---

## 5. V1 Milestones & Functional Requirements

### Milestone 1: Canonical Listing Photos (Cloudflare R2)

**Seller flow:**
1. On `/listings/new` or `/listings/[id]`, the Seller adds one or more photos (file picker or drag-and-drop).
2. Photos upload directly to **Cloudflare R2** using short-lived S3-compatible presigned upload URLs issued by `apps/api`; the browser never receives R2 credentials.
3. The Seller can reorder photos (position `0` is the primary cover photo) and delete photos.
4. Saving/editing photos persists ordered photo metadata tied to the Canonical Listing and Seller.

**Requirements:**
- **Formats & limits:** Accept JPEG, PNG, and WebP (iOS Safari automatically converts iPhone HEIC photos to JPEG on selection). Enforce max file size (10 MB per photo) and photo count (min 1 required before a Publish Run; max 10 per Canonical Listing to stay within both Depop and Facebook Marketplace limits—Depop supports up to 8 photos, so a Publish Run to Depop uses the first 8 in order and warns the Seller if more than 8 are attached).
- **Incomplete drafts (phone → computer workflow):** Sellers can save a Canonical Listing draft with incomplete/blank text fields (for example, uploading photos from their phone and finishing details later on desktop). All 8 core fields (`title`, `description`, `garment_type`, `size_system`, `size_label`, `condition`, `brand`, `price_usd_cents`) are enforced at Publish Run pre-flight via `publishableDraftFieldsSchema`.
- **Ordering:** Deterministic `position` integer (`0..N-1`) preserved across reloads and exposed to the Paired Browser in exact order.
- **Access control:** Photos are private by default and accessible only to the owning Seller (and their active Paired Browser via short-lived signed download URLs scoped to a Publish Run).
- **Deletion:** Removing a photo removes the DB record and schedules/executes object deletion so orphaned files do not accumulate.

---

### Milestone 2: Paired Browser (Chrome Extension & Pairing)

**Seller flow:**
1. The Seller installs the Cents Chrome extension in the Chrome profile that holds their Depop and Facebook Marketplace Sessions.
2. **One-click sign-in / connect (no manual copy-pasting):**
   - From the extension popup, the Seller clicks **Sign in to Cents**, which opens `/account/browser?connect=1` in Chrome (routing through normal Cents password or magic-link login first if the Seller is not already signed in).
   - Or, if already on `/account/browser`, the Seller clicks **Connect this browser**.
3. A minimal bridge content script scoped strictly to the Cents web origin detects the extension and silently hands off a short-lived (5-minute TTL) one-time pairing code generated by `apps/api`. *(A collapsible manual pairing-code fallback remains available if the extension is not detected in the current browser.)*
4. The extension exchanges the one-time code with `apps/api` for a long-lived, revocable **Paired Browser token** (stored in `chrome.storage.local`) and starts periodic background heartbeats (`chrome.alarms`, ~1 min) to update `last_seen_at`, detect revocation (`401`), and poll for queued Publish Runs in Milestone 3.
5. Cents marks this Chrome profile as the Seller's single active Paired Browser. Connecting a new browser automatically revokes the previous Paired Browser token.
6. The Seller can view Paired Browser status (connected/last-seen timestamp, browser label, extension version) on `/account/browser` and click **Unpair** at any time to immediately revoke access.

**Requirements:**
- **Single active Paired Browser invariant:** At most one Paired Browser is active per Seller at a time.
- **Zero-copy-paste default UX:** Connecting from the same Chrome profile uses the Cents web-origin bridge script to pass the one-time code automatically (no hardcoded extension IDs, works identically for local unpacked and Chrome Web Store installs). The same bridge enables instant desktop wakeup when a Seller starts a Publish Run in Milestone 3, while background heartbeats keep status fresh and handle cross-device triggers (e.g., phone -> desktop).
- **Least privilege:** The Paired Browser token can only:
  - Send heartbeats / read its own pairing status.
  - Poll or receive assigned Publish Runs for that Seller.
  - Fetch the selected Canonical Listing payload + short-lived signed photo URLs for an active Publish Run.
  - Report Publish Run step progress, pause reasons, and final Marketplace Listing results.
  - It cannot change passwords, manage auth, or enumerate unrelated listings.
- **Zero marketplace credential storage:** Cents never reads, transmits, or stores Depop or Facebook Marketplace cookies, passwords, or auth tokens.
- **V1 distribution:** Installed as a **local unpacked** Manifest V3 extension (`chrome://extensions`). Built to be Web Store–ready from day one (no remote executable code; permissions scoped strictly to `storage`, `alarms`, `depop.com`, `facebook.com`, the Cents web origin for the pairing/wakeup bridge, and the Cents API origin) so moving to Unlisted / Trusted Testers on the Chrome Web Store for external beta Sellers requires only packaging.

---

### Milestone 3: Publish Run Orchestration & Marketplace Mapping

**Seller flow:**
1. On a Canonical Listing page (`/listings/[id]`), the Seller clicks **Publish** and selects target marketplaces: **Depop**, **Facebook Marketplace**, or both.
2. Cents runs **pre-flight checks**:
   - Canonical Listing passes all required field validations and has at least 1 photo.
   - An active Paired Browser is paired (and recently seen, or the UI prompts the Seller to open Chrome with the extension).
   - Minimal marketplace-required fields not present in the neutral Canonical Listing are collected or prefilled from Seller defaults:
     - **Depop:** Shipping method/weight tier (mapped from `package_size` when set, otherwise required before running) and department/category hint if not unambiguously derivable from `garment_type`.
     - **Facebook Marketplace:** Pickup/listing location (defaultable per Seller), delivery/pickup option, and category mapping from `garment_type`.
   - Duplicate-publish guard: If a `published` Marketplace Listing already exists for that Canonical Listing + marketplace, Cents warns the Seller and requires explicit confirmation before starting another Publish Run for that marketplace.
3. Starting the Publish Run creates a `publish_runs` record and one `publish_run_targets` record per selected marketplace (`depop`, `facebook_marketplace`), both starting in `queued`.
4. The Paired Browser picks up the `queued` Publish Run and executes each target sequentially (one marketplace tab at a time to keep focus and file-upload interactions reliable).

**Deterministic field mapping (V1):**
| Canonical Listing Field | Depop Mapping | Facebook Marketplace Mapping |
| --- | --- | --- |
| `title` + `description` | Description (Depop uses a description field; title prepended as first line if needed) | Title (`title`) + Description (`description`) |
| `garment_type` | Mapped to Depop category/subcategory | Mapped to FB Marketplace Apparel category |
| `size_system` + `size_label` | Mapped to Depop size option | Mapped to FB size field / appended to description if unsupported |
| `condition` (`New`, `Good`, `Fair`) | Mapped to Depop condition enum | Mapped to FB condition (`New`, `Used - Good`, `Used - Fair`) |
| `brand` | Selected from Depop brand autocomplete or fallback "Other" + brand in text | Brand field (when shown) / included in description |
| `price_usd_cents` | Formatted USD price | Formatted whole/decimal USD price |
| `package_size` | Mapped to Depop parcel/shipping size | Used if shipping is enabled; ignored for local pickup |
| `photos[0..N]` | First 8 photos uploaded in order | Up to 10 photos uploaded in order |

**Publish Run target state machine:**
- `queued` -> `running`
- `running` -> `succeeded` (listing submitted and confirmed; captures `external_url` / `external_id` if available)
- `running` -> `needs_attention` (paused for Seller action: `session_expired`, `captcha_required`, `missing_field`, `selector_changed`, or `ambiguous_submit`)
- `needs_attention` -> `running` (Seller resolves issue in tab and clicks **Resume** in extension/web) OR `succeeded` (Seller manually clicks Publish in tab and marks/confirms completion) OR `cancelled`
- `running` -> `failed` (unrecoverable error, network failure, or timeout)
- `queued` / `needs_attention` -> `cancelled`

---

### Milestone 4: End-to-End Marketplace Automation (Depop & Facebook Marketplace)

**Extension automation architecture (three-part split):**
To keep deterministic execution maintainable and extensible across marketplaces without over-abstracting V1, `apps/extension` separates shared automation mechanics from marketplace-specific quirks:
1. **Background coordinator (`src/background.ts`):** Owns API communication, the Paired Browser token, `chrome.alarms` heartbeats, sequential marketplace tab orchestration, and fetching signed R2 photo bytes (avoiding marketplace CORS before transferring files to the content script).
2. **Shared DOM automation engine (`src/engine.ts`):** Reusable, SPA-safe primitives shared by every marketplace:
   - `MutationObserver`-based `waitForElement` for dynamically rendered React/Relay UI (no brittle fixed sleeps).
   - Native prototype value setters (`HTMLInputElement`/`HTMLTextAreaElement`) with `input`/`change`/`blur` event dispatching.
   - Custom combobox/dropdown selection and `DataTransfer`-based `<input type="file">` photo attachment.
   - **Semantic multi-strategy locators:** Prefers `aria-label` / associated `<label>` text, then `name` / `placeholder` / `data-testid`, before structural fallbacks. Because all lookups pass through one engine helper, an optional **Jev-assisted decision fallback** can be layered into `engine.ts` post-V1 without changing marketplace adapters.
   - **Per-step validation layer:** Reads back DOM state after each step to verify values took hold instead of assuming success.
3. **Marketplace adapters (`src/adapters/depop.ts`, `src/adapters/facebook.ts`):** Small, declarative per-marketplace modules defining the create-listing URL, session/CAPTCHA gate detectors, field/value transformations, ordered named steps (`photos`, `title`, `description`, `category`, `size`, `condition`, `brand`, `price`, `shipping`/`location`), and submit/URL extraction. Failing any named step immediately pauses with `needs_attention (selector_changed, step)`.

**Execution model inside the Paired Browser:**
1. For each target marketplace in the Publish Run, `background.ts` opens (or focuses) the marketplace's create-listing page in a tab within the Seller's Chrome profile.
2. **Session check:** Adapter verifies the Seller has an active Marketplace Session (not redirected to login). If logged out, transitions target to `needs_attention (session_expired)` and notifies the Seller to sign in.
3. **Photo upload:** `background.ts` fetches the Canonical Listing's photos via short-lived signed URLs and passes them to the content script, which attaches them to the marketplace's file input in order via `engine.ts`.
4. **Form fill & per-step verification:** Adapter runs its ordered named steps through `engine.ts`, confirming each field's DOM state after filling.
5. **Pre-submit verification:** Confirms required fields are populated and no inline validation errors or CAPTCHA/verification gates are visible.
   - If a CAPTCHA, verification challenge, or unmapped required field is present, **stop immediately**, transition target to `needs_attention`, and highlight the tab for the Seller. **The extension must never attempt to solve or bypass CAPTCHAs or anti-bot challenges.**
6. **Auto-submit & confirmation:** Clicks the marketplace's Publish/Post button, waits for post-submit navigation or confirmation state, extracts the new listing URL/ID when available, and reports `succeeded` to `apps/api`.
7. **Marketplace Listing upsert:** `apps/api` records/updates the `marketplace_listings` row (`canonical_listing_id`, `marketplace`, `status = 'published'`, `external_id`, `external_url`, `published_at`).

---

### Milestone 5: Minimal Functional Web UI (shadcn)

Keep styling consistent with the minimal brutalist tokens and typography in [`apps/web/AGENTS.md`](../apps/web/AGENTS.md), using shadcn components from `@/components/ui/*` (installed via `cd apps/web && npx shadcn@latest add <component>`) for accessible interactive behaviors:
- **Canonical Listing editor (`/listings/[id]`):**
  - Photo upload, reorder (keyboard-accessible move up/down or drag-and-drop), and delete controls.
  - Marketplace publish status badges (`Not published`, `Published` with external link, `Needs attention`, `Failed`).
  - **Publish** dialog/drawer: select Depop / Facebook Marketplace, enter or confirm minimal required marketplace fields (e.g., FB location, Depop shipping if `package_size` is empty), and start a Publish Run.
  - Live Publish Run status panel (polling `apps/api`) showing per-marketplace progress, pause reason, and actions (**Retry**, **Cancel**, **Open listing**).
- **Paired Browser settings (`/account/browser`):**
  - Shows current Paired Browser status (connected/unpaired, last seen, browser label, extension version).
  - One-click **Connect this browser** action when the extension is detected (auto-triggered on `/account/browser?connect=1` from the extension popup), plus a collapsible manual pairing-code fallback with countdown timer and copy action.
  - **Unpair browser** confirmation dialog.

---

## 6. Architecture, Data Model & API Surface Impact

### Workspaces
- `packages/contracts`: Add Zod schemas for photos, Paired Browser status/pairing, Publish Runs, Publish Run targets, minimal marketplace pre-flight fields, and Marketplace Listings.
- `apps/api`: Add Effect services (`PhotoStorage` backed by Cloudflare R2 via S3-compatible presigned URLs + a local in-memory/fixture adapter for tests, `ListingPhotos`, `PairedBrowsers`, `PublishRuns`) following the existing `Context.Service` + `Data.TaggedError` + Express boundary pattern in [`docs/effect-migration.md`](effect-migration.md).
- **Photo storage:** Private **Cloudflare R2** bucket configured via API-only env vars (`R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, validated in `apps/api/src/config.ts`). R2 CORS policy allows `PUT` from `NEXT_PUBLIC_SITE_URL` for direct browser uploads.
- `apps/web`: Minimal UI additions using shadcn (`@/components/ui/*`, `@base-ui/react`, Tailwind v4, `lucide-react`) for dialogs, alert dialogs, menus, and reorderable photo controls.
- `apps/extension` (new workspace): Manifest V3 Chrome extension (TypeScript, built with `esbuild`) structured around a clean separation of concerns: background coordinator (`src/background.ts` for pairing token, `chrome.alarms` heartbeat, Publish Run orchestration, and signed R2 photo fetching), popup/status UI (`src/popup.ts`), Cents web-origin bridge (`src/cents-bridge.ts` for one-click pairing & Publish Run wakeup), shared deterministic DOM engine (`src/engine.ts` for SPA-safe primitives, semantic locators, and per-step verification), and isolated marketplace adapters (`src/adapters/depop.ts`, `src/adapters/facebook.ts`).

### Proposed Database Tables (Supabase Migrations)
1. `listing_photos`: `id`, `listing_id` (FK), `seller_id`, `storage_key`, `mime_type`, `byte_size`, `position`, `created_at`.
2. `paired_browsers`: `id`, `seller_id` (unique partial index where `revoked_at IS NULL`), `token_hash`, `label`, `extension_version`, `paired_at`, `last_seen_at`, `revoked_at`.
3. `pairing_codes`: `id`, `seller_id`, `code_hash`, `expires_at`, `consumed_at`, `created_at`.
4. `seller_marketplace_defaults`: `seller_id`, `marketplace`, `defaults_json` (e.g., Facebook Marketplace default location & delivery preference), `updated_at`.
5. `publish_runs`: `id`, `seller_id`, `listing_id` (FK), `listing_revision`, `status`, `created_at`, `completed_at`.
6. `publish_run_targets`: `id`, `publish_run_id` (FK), `marketplace` (`depop` | `facebook_marketplace`), `status`, `preflight_json`, `pause_reason`, `error_message`, `started_at`, `completed_at`.
7. `marketplace_listings`: `id`, `seller_id`, `listing_id` (FK), `marketplace`, `status` (`published` | `failed`), `external_id`, `external_url`, `last_publish_run_id`, `published_at`, `updated_at`.

### Proposed API Endpoints (`apps/api`)
- **Photos (Seller session):**
  - `POST /api/listings/:id/photos/upload-url` — issue signed upload URL + pending photo record
  - `POST /api/listings/:id/photos/:photoId/confirm` — verify upload & attach at next position
  - `PUT /api/listings/:id/photos/order` — reorder photos
  - `DELETE /api/listings/:id/photos/:photoId` — delete photo
- **Paired Browser (Seller session + Pairing exchange):**
  - `GET /api/browser` — current Paired Browser status
  - `POST /api/browser/pairing-code` — generate short-lived pairing code
  - `DELETE /api/browser` — revoke active Paired Browser
  - `POST /api/extension/pair` — exchange pairing code for Paired Browser token (unauthenticated, rate-limited)
- **Publish Runs (Seller session):**
  - `POST /api/listings/:id/publish-runs` — validate pre-flight & create Publish Run
  - `GET /api/publish-runs/:runId` — poll Publish Run + target statuses
  - `POST /api/publish-runs/:runId/cancel` — cancel queued/paused targets
- **Extension Execution (Paired Browser bearer token):**
  - `POST /api/extension/heartbeat` — update `last_seen_at` and check for next `queued` Publish Run
  - `GET /api/extension/publish-runs/:runId/payload` — fetch Canonical Listing snapshot + short-lived signed photo download URLs
  - `POST /api/extension/publish-runs/:runId/targets/:marketplace/status` — report `running`, `needs_attention`, `succeeded` (with `external_id`/`external_url`), or `failed`

---

## 7. Edge Cases, Failure Modes & Security Boundaries

| Scenario | Expected Behavior |
| --- | --- |
| **Partial success** (Depop succeeds, FB Marketplace pauses/fails) | Depop target is recorded as `succeeded` + `marketplace_listings` updated; FB Marketplace target is `needs_attention` or `failed`. Seller can retry only FB Marketplace without re-publishing to Depop. |
| **Expired Marketplace Session** | Extension detects login redirect before filling, transitions target to `needs_attention (session_expired)`, keeps tab open for Seller to log in, and allows Resume. |
| **CAPTCHA / anti-bot gate** | Extension stops immediately, transitions target to `needs_attention (captcha_required)`, never attempts to solve or bypass it, and hands control to the Seller. |
| **Marketplace DOM/selector drift** | Content script uses resilient semantic/label-based locators where possible and fails fast with `needs_attention (selector_changed)` + step name rather than submitting broken data. |
| **Tab closed or browser quits mid-run** | Stale `running` targets that stop receiving heartbeats after a timeout (e.g., 5 minutes) transition to `failed` with a clear message; if submit was already clicked (`ambiguous_submit`), prompt Seller to verify on the marketplace before retrying to avoid duplicates. |
| **Concurrent Publish Runs** | Only one active (`queued` or `running`) Publish Run per Seller is allowed at a time in V1; attempting to start a second returns `409 Conflict`. |
| **Listing edited while Publish Run is queued** | Publish Run captures `listing_revision` and uses the current saved snapshot when fetched; if the Seller edits mid-run, the UI indicates which revision was published. |
| **Security & trust boundaries** | Extension token is hashed at rest (`token_hash`), scoped strictly to extension endpoints, and revocable immediately. All existing Origin/JSON/CSRF checks apply to Seller web endpoints; extension endpoints use `Authorization: Bearer <token>` and strict Zod DTO validation. |

---

## 8. V1 Verification & Acceptance Criteria

V1 is complete when all of the following pass:

1. **Photos:** A Seller can upload 1–10 photos to a Canonical Listing, reorder them, delete one, reload the page, and see the exact saved order; unauthorized Sellers cannot read or mutate another Seller's photos.
2. **Pairing:** A Seller can connect a Chrome profile via one-click sign-in (silently exchanging a short-lived one-time code via the Cents web bridge, with manual code fallback), see it marked active with live heartbeat timestamps in Cents, replace it by connecting a second profile (revoking the first), and unpair it completely.
3. **End-to-end Depop publish:** From a Canonical Listing with photos, a Seller triggers a Publish Run for Depop; the Paired Browser opens Depop, uploads photos, fills mapped fields, submits automatically, and records a `published` Marketplace Listing in Cents.
4. **End-to-end Facebook Marketplace publish:** Same flow for Facebook Marketplace, using the Seller's default/confirmed location and mapped fields, recording a `published` Marketplace Listing in Cents.
5. **Dual-marketplace Publish Run & partial failure recovery:** A single Publish Run targeting both Depop and Facebook Marketplace completes both sequentially; if one pauses (`needs_attention`), the other's result is preserved and the Seller can resume or retry the blocked target independently.
6. **Human handoff safety:** Simulated expired session, missing field, or verification prompt transitions the target to `needs_attention` without submitting invalid data or attempting to bypass any gate.
7. **Quality gates:** `npm run typecheck`, `npm run lint`, `npm run test:api`, `npm test`, and `npm run test:production` all pass, with new automated tests covering photo storage contracts, pairing token lifecycle, Publish Run state transitions, and extension payload authorization.

---

## 9. Open Questions to Resolve Before Implementation

1. **Depop & Facebook Marketplace exact form requirements:** Before implementing Milestone 4, do a live walkthrough of both create-listing forms in Chrome to lock down the exact required fields (e.g., Depop department/brand/shipping tiers; FB Marketplace location/delivery/category selectors) and confirm what belongs in `seller_marketplace_defaults`.

## 10. Post-V1 Evolution Notes
- **Hybrid Extension + Jev:** Once deterministic publishing works end-to-end, add Jev via `apps/api` as a targeted helper for dynamic dropdown/taxonomy matching and selector-drift recovery inside the Paired Browser extension.
- **Chrome Web Store distribution:** Package the extension as Unlisted / Trusted Testers when onboarding external beta Sellers for automatic updates.
