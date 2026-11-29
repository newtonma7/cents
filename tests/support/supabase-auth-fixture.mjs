import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";

const messages = new Map();
const pendingTokens = new Map();
const pendingCodes = new Map();
let nextEmailFlow = null;
const accessTokens = new Map();
const refreshTokens = new Map();
const refreshTokenByAccessToken = new Map();
const sellers = new Map();
const passwordAccounts = new Map([
  ["seller-one@example.com", " fixture-password-one "],
  ["seller-two@example.com", "fixture-password-two"],
]);
const listings = new Map();
let messageNumber = 0;
let nextMutationFault = null;
let nextReadFaults = 0;
let nextSessionMode = null;
let authFault = null;
const refreshedSessions = new Map();

function json(response, status, body) {
  if (status >= 400 && body && typeof body.message === "string") {
    body = { ...body, message: body.message + " private-provider-payload" };
  }
  response.writeHead(status, { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" });
  response.end(JSON.stringify(body));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

function base64url(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function sellerFor(email) {
  if (sellers.has(email)) {
    return sellers.get(email);
  }

  const now = new Date().toISOString();
  const digest = createHash("sha256").update(email).digest("hex");
  const id = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  const seller = {
    id,
    aud: "authenticated",
    role: "authenticated",
    email,
    email_confirmed_at: now,
    confirmed_at: now,
    last_sign_in_at: now,
    phone: "",
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: { email, email_verified: true, sub: id },
    identities: [],
    created_at: now,
    updated_at: now,
    is_anonymous: false,
  };
  sellers.set(email, seller);
  return seller;
}

function sessionFor(seller, mode = null) {
  if (mode === "expired-chunked") seller = { ...seller, user_metadata: { ...seller.user_metadata, padding: "x".repeat(8000) } };
  const lifetime = mode?.startsWith("expired") ? -60 : 3600;
  const now = Math.floor(Date.now() / 1000);
  const accessToken = [
    base64url({ alg: "HS256", typ: "JWT" }),
    base64url({
      aud: "authenticated",
      exp: now + lifetime,
      iat: now,
      iss: "http://127.0.0.1:54321/auth/v1",
      role: "authenticated",
      sub: seller.id,
      email: seller.email,
      session_id: randomUUID(),
    }),
    "test-signature",
  ].join(".");
  const refreshToken = randomUUID();
  accessTokens.set(accessToken, seller);
  refreshTokens.set(refreshToken, seller);
  refreshTokenByAccessToken.set(accessToken, refreshToken);

  return {
    access_token: accessToken,
    token_type: "bearer",
    expires_in: lifetime,
    expires_at: now + lifetime,
    refresh_token: refreshToken,
    user: seller,
  };
}

function bearerToken(request) {
  const authorization = request.headers.authorization ?? "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7) : null;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1:54321");

  if (url.pathname === "/health") {
    response.writeHead(200).end("ok");
    return;
  }

  if (url.pathname === "/test/fault" && request.method === "POST") {
    const body = await readJson(request);
    if (body.mode === "read-failure") nextReadFaults = body.count ?? 1;
    else if (body.mode === "clear-read-failure") nextReadFaults = 0;
    else nextMutationFault = body.mode;
    json(response, 200, {});
    return;
  }

  if (url.pathname === "/test/auth" && request.method === "POST") {
    const body = await readJson(request);
    nextSessionMode = body.session ?? null;
    nextEmailFlow = body.emailFlow ?? null;
    authFault = body.fault ?? null;
    json(response, 200, {});
    return;
  }

  if (url.pathname === "/test/inbox" && request.method === "GET") {
    const message = messages.get(url.searchParams.get("email"));
    if (!message) {
      json(response, 404, { message: "No message" });
      return;
    }
    json(response, 200, message);
    return;
  }

  if (url.pathname === "/auth/v1/otp" && request.method === "POST") {
    if (authFault === "otp-outage") { json(response, 503, { message: "Temporary outage" }); return; }
    const body = await readJson(request);
    const email = body.email;
    if (typeof email !== "string") {
      json(response, 422, { message: "Email is required" });
      return;
    }

    const tokenHash = `test-token-${++messageNumber}`;
    pendingTokens.set(tokenHash, email);
    const redirectTo =
      url.searchParams.get("redirect_to") ??
      body.redirect_to ??
      "http://127.0.0.1:3000/auth/confirm";
    const confirmation = new URL(redirectTo);
    confirmation.searchParams.set("token_hash", tokenHash);
    confirmation.searchParams.set("type", "email");
    if (nextEmailFlow === "pkce") {
      nextEmailFlow = null;
      pendingTokens.set(tokenHash, { email, redirectTo, challenge: body.code_challenge });
      const verify = new URL("/auth/v1/verify", "http://127.0.0.1:54321");
      verify.searchParams.set("token", "pkce_" + tokenHash);
      verify.searchParams.set("type", sellers.has(email) ? "magiclink" : "signup");
      verify.searchParams.set("redirect_to", redirectTo);
      messages.set(email, { link: verify.toString() });
    } else {
      messages.set(email, { link: confirmation.toString() });
    }
    json(response, 200, {});
    return;
  }

  if (url.pathname === "/auth/v1/verify" && request.method === "GET") {
    const token = url.searchParams.get("token")?.replace(/^pkce_/, "");
    const pending = pendingTokens.get(token);
    if (!pending || typeof pending === "string") {
      json(response, 403, { message: "Invalid or expired token" });
      return;
    }
    pendingTokens.delete(token);
    const code = randomUUID();
    pendingCodes.set(code, pending);
    const callback = new URL(pending.redirectTo);
    callback.searchParams.set("code", code);
    response.writeHead(303, { location: callback.toString() }).end();
    return;
  }

  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce" && request.method === "POST") {
    if (authFault === "verify-outage") { json(response, 503, { message: "Temporary outage" }); return; }
    const body = await readJson(request);
    const pending = pendingCodes.get(body.auth_code);
    const challenge = typeof body.code_verifier === "string"
      ? createHash("sha256").update(body.code_verifier).digest("base64url") : null;
    if (!pending || !challenge || challenge !== pending.challenge) {
      json(response, 400, { code: "bad_code_verifier", message: "Invalid code or verifier" });
      return;
    }
    pendingCodes.delete(body.auth_code);
    const mode = nextSessionMode;
    nextSessionMode = null;
    json(response, 200, sessionFor(sellerFor(pending.email), mode));
    return;
  }

  if (url.pathname === "/auth/v1/verify" && request.method === "POST") {
    if (authFault === "verify-outage") { json(response, 503, { message: "Temporary outage" }); return; }
    const body = await readJson(request);
    const email = pendingTokens.get(body.token_hash);
    if (!email || body.type !== "email") {
      json(response, 403, { message: "Invalid or expired token" });
      return;
    }

    pendingTokens.delete(body.token_hash);
    const mode = nextSessionMode;
    nextSessionMode = null;
    json(response, 200, sessionFor(sellerFor(email), mode));
    return;
  }

  if (url.pathname === "/rest/v1/canonical_listings") {
    const seller = accessTokens.get(bearerToken(request));
    if (!seller) {
      json(response, 401, { message: "Invalid token" });
      return;
    }

    if (request.method === "POST") {
      const body = await readJson(request);
      const fault = nextMutationFault;
      nextMutationFault = null;
      if (fault === "before-commit") {
        json(response, 503, { message: "Temporary insert failure" });
        return;
      }
      if (listings.has(body.id)) {
        json(response, 409, { code: "23505", message: "Duplicate listing" });
        return;
      }
      const now = new Date().toISOString();
      const listing = {
        id: body.id,
        seller_id: seller.id,
        title: body.title,
        description: body.description,
        garment_type: body.garment_type,
        size_system: body.size_system,
        size_label: body.size_label,
        condition: body.condition,
        brand: body.brand,
        price_usd_cents: body.price_usd_cents,
        package_size: body.package_size ?? null,
        revision: fault === "invalid-unrelated" ? 0 : 1,
        created_at: now,
        updated_at: now,
      };
      listings.set(body.id, listing);
      if (fault === "after-commit") {
        response.destroy();
        return;
      }
      response.writeHead(201).end();
      return;
    }

    if (request.method === "PATCH") {
      const body = await readJson(request);
      const fault = nextMutationFault;
      nextMutationFault = null;
      if (fault === "before-commit") {
        json(response, 503, { message: "Temporary update failure" });
        return;
      }
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      const revision = url.searchParams.get("revision")?.replace(/^eq\./, "");
      const sellerId = url.searchParams.get("seller_id")?.replace(/^eq\./, "");
      const listing = listings.get(id);
        const editable = [
            "title", "description", "garment_type", "size_system", "size_label", "condition",
            "brand", "price_usd_cents", "package_size",
        ];
      if (Object.keys(body).some((key) => !editable.includes(key))) {
        json(response, 403, { message: "Column permission denied" });
        return;
      }
      if (!listing || listing.seller_id !== seller.id || (sellerId && sellerId !== seller.id) || (revision && listing.revision !== Number(revision))) {
        json(response, 200, []);
        return;
      }
      Object.assign(listing, body, { revision: listing.revision + 1, updated_at: new Date().toISOString() });
      if (fault === "after-commit" || fault === "after-commit-unreadable") {
        if (fault === "after-commit-unreadable") nextReadFaults = 1;
        response.destroy();
        return;
      }
      const columns = url.searchParams.get("select")?.split(",").map((column) => column.trim());
      json(response, 200, [columns ? Object.fromEntries(columns.map((column) => [column, listing[column]])) : listing]);
      return;
    }

    if (request.method === "GET") {
      if (nextReadFaults > 0) {
        nextReadFaults--;
        json(response, 400, { message: "Injected read failure" });
        return;
      }
      const requestedId = url.searchParams.get("id")?.replace(/^eq\./, "");
      const owned = [...listings.values()].filter(
        (listing) => listing.seller_id === seller.id,
      );
      const selected = requestedId
        ? owned.filter((listing) => listing.id === requestedId)
        : owned.sort((left, right) => right.created_at.localeCompare(left.created_at));
      const acceptsObject = request.headers.accept?.includes("vnd.pgrst.object");
      if (acceptsObject && selected.length === 0) {
        json(response, 406, { code: "PGRST116", message: "No rows found" });
        return;
      }
      const columns = url.searchParams.get("select")?.split(",").map((column) => column.trim());
      const rows = columns
        ? selected.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]])))
        : selected;
      json(response, 200, acceptsObject ? rows[0] : rows);
      return;
    }
  }

  if (url.pathname === "/auth/v1/logout" && request.method === "POST") {
    if (authFault === "logout-outage") { json(response, 503, { message: "Temporary outage" }); return; }
    const accessToken = bearerToken(request);
    const refreshToken = refreshTokenByAccessToken.get(accessToken);
    if (!accessTokens.has(accessToken) || !refreshToken) {
      json(response, 401, { message: "Invalid token" });
      return;
    }
    refreshTokens.delete(refreshToken);
    refreshTokenByAccessToken.delete(accessToken);
    response.writeHead(204).end();
    return;
  }

  if (url.pathname === "/auth/v1/user" && request.method === "PUT") {
    const seller = accessTokens.get(bearerToken(request));
    if (!seller) { json(response, 401, { message: "Invalid token" }); return; }
    if (authFault === "password-update-weak") { json(response, 422, { code: "weak_password", message: "Password is too weak" }); return; }
    if (authFault === "password-update-same") { json(response, 422, { code: "same_password", message: "Password is unchanged" }); return; }
    if (authFault === "password-update-reauth") { json(response, 403, { code: "reauthentication_needed", message: "Recent login required" }); return; }
    if (authFault === "password-update-mfa") { json(response, 403, { code: "insufficient_aal", message: "Additional verification required" }); return; }
    if (authFault === "password-update-outage") { json(response, 503, { message: "Temporary outage" }); return; }
    if (authFault === "password-update-unknown") { json(response, 400, { code: "unknown_auth_error", message: "Private provider failure" }); return; }
    const body = await readJson(request);
    if (typeof body.password !== "string") { json(response, 422, { message: "Password required" }); return; }
    passwordAccounts.set(seller.email, body.password);
    json(response, 200, seller);
    return;
  }

  if (url.pathname === "/auth/v1/user" && request.method === "GET") {
    if (authFault === "user-outage") { json(response, 503, { message: "Temporary outage" }); return; }
    if (authFault === "user-invalid") { json(response, 401, { code: "bad_jwt", message: "Invalid token" }); return; }
    const seller = accessTokens.get(bearerToken(request));
    if (!seller) {
      json(response, 401, { message: "Invalid token" });
      return;
    }
    json(response, 200, seller);
    return;
  }

  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password" && request.method === "POST") {
    if (authFault === "password-outage") { json(response, 503, { message: "Temporary outage" }); return; }
    if (authFault === "password-unknown-400") { json(response, 400, { code: "unexpected_provider_code", message: "Private provider failure" }); return; }
    const body = await readJson(request);
    if (passwordAccounts.get(body.email) !== body.password) {
      json(response, 400, { code: "invalid_credentials", message: "Invalid login credentials" });
      return;
    }
    const mode = nextSessionMode;
    nextSessionMode = null;
    json(response, 200, sessionFor(sellerFor(body.email), mode));
    return;
  }

  if (
    url.pathname === "/auth/v1/token" &&
    url.searchParams.get("grant_type") === "refresh_token" &&
    request.method === "POST"
  ) {
    const body = await readJson(request);
    if (authFault === "refresh-outage") { json(response, 503, { message: "Temporary outage" }); return; }
    if (authFault === "refresh-rate-limit") { json(response, 429, { message: "Rate limited" }); return; }
    if (authFault === "refresh-unknown-outage") { json(response, 507, { message: "Temporary infrastructure error" }); return; }
    if (authFault === "refresh-invalid") { json(response, 400, { code: "refresh_token_not_found", message: "Invalid refresh token" }); return; }
    const previous = refreshedSessions.get(body.refresh_token);
    if (previous) { json(response, 200, previous); return; }
    const seller = refreshTokens.get(body.refresh_token);
    if (!seller) {
      json(response, 401, { message: "Invalid refresh token" });
      return;
    }
    const session = sessionFor(sellers.get(seller.email));
    refreshedSessions.set(body.refresh_token, session);
    json(response, 200, session);
    return;
  }

  json(response, 404, { message: "Not found" });
});

server.listen(54321, "127.0.0.1");
