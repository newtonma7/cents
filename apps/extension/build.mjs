import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(root, "dist");

function parseOrigin(raw, fallback) {
    const url = new URL(raw || fallback);
    if (!["http:", "https:"].includes(url.protocol)) {
        throw new Error(`Invalid origin: ${raw}`);
    }
    return url.origin;
}

const apiOrigin = parseOrigin(process.env.CENTS_API_ORIGIN, "http://localhost:3001");
const webOrigin = parseOrigin(process.env.CENTS_WEB_ORIGIN, "http://localhost:3000");

mkdirSync(distDir, { recursive: true });

const shared = {
    outdir: distDir,
    bundle: true,
    platform: "browser",
    target: "chrome120",
    define: {
        __CENTS_API_ORIGIN__: JSON.stringify(apiOrigin),
        __CENTS_WEB_ORIGIN__: JSON.stringify(webOrigin),
    },
};

await Promise.all([
    build({
        ...shared,
        entryPoints: [
            resolve(root, "src/background.ts"),
            resolve(root, "src/popup.ts"),
        ],
        format: "esm",
    }),
    build({
        ...shared,
        entryPoints: [resolve(root, "src/cents-bridge.ts")],
        format: "iife",
    }),
]);

const manifest = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
manifest.host_permissions = [
    `${apiOrigin}/*`,
    `${webOrigin}/*`,
    "https://*.depop.com/*",
    "https://*.facebook.com/*",
];
manifest.content_scripts = [
    {
        matches: [`${webOrigin}/*`],
        js: ["cents-bridge.js"],
        run_at: "document_idle",
    },
];

writeFileSync(resolve(distDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
copyFileSync(resolve(root, "popup.html"), resolve(distDir, "popup.html"));
