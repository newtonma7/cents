import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { Effect } from "effect";
import { InvalidApiConfig, readConfig } from "../apps/api/src/config.js";
import { fixtureOrigin, webOrigin } from "./support/api";

test("readConfig succeeds with default port 3001 and explicit port", async () => {
    const withDefault = await Effect.runPromise(readConfig({
        NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "public-anon-key",
        NEXT_PUBLIC_SITE_URL: "https://cents.example.com/",
    }));
    expect(withDefault).toEqual({
        supabaseUrl: "https://example.supabase.co",
        supabaseKey: "public-anon-key",
        webOrigin: "https://cents.example.com",
        port: 3001,
        r2: null,
    });

    const withExplicitPort = await Effect.runPromise(readConfig({
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-anon-key",
        NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3000",
        PORT: "4123",
    }));
    expect(withExplicitPort.port).toBe(4123);
});

test("readConfig fails with InvalidApiConfig without leaking secret env values", async () => {
    const secretUrl = "file:///super-secret-provider-url";
    const secretKey = "super-secret-anon-key-value";
    const error = await Effect.runPromise(Effect.flip(readConfig({
        NEXT_PUBLIC_SUPABASE_URL: secretUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: secretKey,
        NEXT_PUBLIC_SITE_URL: webOrigin,
        PORT: "3001",
    })));
    expect(error).toBeInstanceOf(InvalidApiConfig);
    expect(error._tag).toBe("InvalidApiConfig");
    expect(error.message).toBe("Invalid API configuration. Check required environment variables.");
    expect(error.message).not.toContain(secretUrl);
    expect(error.message).not.toContain(secretKey);

    const badOriginError = await Effect.runPromise(Effect.flip(readConfig({
        NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: secretKey,
        NEXT_PUBLIC_SITE_URL: "https://cents.example.com/nested?secret=1",
    })));
    expect(badOriginError).toBeInstanceOf(InvalidApiConfig);
    expect(badOriginError.message).not.toContain("nested");
    expect(badOriginError.message).not.toContain(secretKey);
});

test("readConfig evaluates env lazily on execution", async () => {
    const env: NodeJS.ProcessEnv = {
        NEXT_PUBLIC_SUPABASE_URL: "not-a-valid-url",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
        NEXT_PUBLIC_SITE_URL: "not-an-origin",
    };
    const effect = readConfig(env);

    env.NEXT_PUBLIC_SUPABASE_URL = "https://lazy.supabase.co";
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "lazy-anon-key";
    env.NEXT_PUBLIC_SITE_URL = "https://lazy.example.com";
    env.PORT = "4567";

    const config = await Effect.runPromise(effect);
    expect(config).toEqual({
        supabaseUrl: "https://lazy.supabase.co",
        supabaseKey: "lazy-anon-key",
        webOrigin: "https://lazy.example.com",
        port: 4567,
        r2: null,
    });
});

test("main.ts exits with code 1 on EADDRINUSE without leaking env secrets", async () => {
    const blocker = createServer();
    await new Promise<void>((resolve, reject) => {
        blocker.once("error", reject);
        blocker.listen(0, () => resolve());
    });
    const { port } = blocker.address() as AddressInfo;
    const secretKey = "private-listen-conflict-anon-key";
    const secretUrl = "http://127.0.0.1:54321/private-listen-conflict-url";
    try {
        const result = spawnSync(process.execPath, ["--import", "tsx", "apps/api/src/main.ts"], {
            env: {
                ...process.env,
                PORT: String(port),
                NEXT_PUBLIC_SITE_URL: webOrigin,
                NEXT_PUBLIC_SUPABASE_URL: secretUrl,
                NEXT_PUBLIC_SUPABASE_ANON_KEY: secretKey,
            },
            encoding: "utf8",
            timeout: 5000,
        });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`API server failed to listen on port ${port}`);
        expect(result.stderr).toContain("EADDRINUSE");
        expect(result.stderr).not.toContain(secretKey);
        expect(result.stderr).not.toContain(secretUrl);
    } finally {
        await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
});

test("main.ts shuts down cleanly with exit code 0 on SIGINT", async ({ request }) => {
    const probe = createServer();
    await new Promise<void>((resolve, reject) => {
        probe.once("error", reject);
        probe.listen(0, () => resolve());
    });
    const { port } = probe.address() as AddressInfo;
    await new Promise<void>((resolve) => probe.close(() => resolve()));

    const child = spawn(process.execPath, ["--import", "tsx", "apps/api/src/main.ts"], {
        env: {
            ...process.env,
            PORT: String(port),
            NEXT_PUBLIC_SITE_URL: webOrigin,
            NEXT_PUBLIC_SUPABASE_URL: fixtureOrigin,
            NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
        },
        stdio: ["ignore", "pipe", "pipe"],
    });
    const stopped = new Promise<void>((resolve, reject) => {
        child.once("exit", () => resolve());
        child.once("error", reject);
    });
    try {
        await expect.poll(async () => {
            try {
                return (await request.get(`http://127.0.0.1:${port}/healthz`)).status();
            } catch {
                return 0;
            }
        }).toBe(200);
    } finally {
        child.kill("SIGINT");
        await stopped;
    }
    expect(child.exitCode).toBe(0);
});
