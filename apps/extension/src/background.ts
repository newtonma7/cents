import {
    extensionHeartbeatResponseSchema,
    extensionPairResponseSchema,
    type PairedBrowser,
} from "@cents/contracts";

const storageKey = "centsPairedBrowser";
const heartbeatAlarm = "cents-heartbeat";

type StoredPairing = {
    token: string;
    browser: PairedBrowser;
};

type ExtensionRequest =
    | { type: "GET_STATUS" }
    | { type: "PAIR"; code: string }
    | { type: "HEARTBEAT" };

type ExtensionResponse =
    | { ok: true; browser: PairedBrowser | null; webOrigin: string; version: string }
    | { ok: false; error: string };

function extensionVersion(): string {
    return chrome.runtime.getManifest().version;
}

function browserLabel(): string {
    const ua = navigator.userAgent;
    const os = ua.includes("Mac")
        ? "macOS"
        : ua.includes("Windows")
            ? "Windows"
            : ua.includes("CrOS")
                ? "ChromeOS"
                : ua.includes("Linux")
                    ? "Linux"
                    : "Desktop";
    return `Chrome on ${os}`;
}

async function readPairing(): Promise<StoredPairing | null> {
    const stored = await chrome.storage.local.get(storageKey);
    const value = stored[storageKey];
    if (!value || typeof value !== "object") {
        return null;
    }
    const record = value as Partial<StoredPairing>;
    if (typeof record.token !== "string" || !record.browser) {
        return null;
    }
    return { token: record.token, browser: record.browser };
}

async function clearPairing(): Promise<void> {
    await chrome.storage.local.remove(storageKey);
    await chrome.alarms.clear(heartbeatAlarm);
}

async function scheduleHeartbeat(): Promise<void> {
    await chrome.alarms.create(heartbeatAlarm, { periodInMinutes: 1 });
}

async function sendHeartbeat(): Promise<PairedBrowser | null> {
    const pairing = await readPairing();
    if (!pairing) {
        await chrome.alarms.clear(heartbeatAlarm);
        return null;
    }
    try {
        const response = await fetch(`${__CENTS_API_ORIGIN__}/api/extension/heartbeat`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${pairing.token}`,
            },
            body: JSON.stringify({ extensionVersion: extensionVersion() }),
        });
        if (response.status === 401) {
            await clearPairing();
            return null;
        }
        if (!response.ok) {
            return pairing.browser;
        }
        const parsed = extensionHeartbeatResponseSchema.parse(await response.json());
        await chrome.storage.local.set({
            [storageKey]: { token: pairing.token, browser: parsed.browser },
        });
        return parsed.browser;
    } catch {
        return pairing.browser;
    }
}

async function pairWithCode(code: string): Promise<ExtensionResponse> {
    try {
        const response = await fetch(`${__CENTS_API_ORIGIN__}/api/extension/pair`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                code,
                label: browserLabel(),
                extensionVersion: extensionVersion(),
            }),
        });
        if (!response.ok) {
            const body = await response.json().catch(() => null) as { message?: string } | null;
            return {
                ok: false,
                error: body?.message
                    || "Could not pair this browser. Check the code and try again.",
            };
        }
        const parsed = extensionPairResponseSchema.parse(await response.json());
        await chrome.storage.local.set({
            [storageKey]: { token: parsed.token, browser: parsed.browser },
        });
        await scheduleHeartbeat();
        const latest = await sendHeartbeat();
        return {
            ok: true,
            browser: latest ?? parsed.browser,
            webOrigin: __CENTS_WEB_ORIGIN__,
            version: extensionVersion(),
        };
    } catch {
        return {
            ok: false,
            error: "Could not reach Cents. Check that the server is running and try again.",
        };
    }
}

async function handleMessage(message: ExtensionRequest): Promise<ExtensionResponse> {
    if (message.type === "GET_STATUS") {
        const pairing = await readPairing();
        return {
            ok: true,
            browser: pairing?.browser ?? null,
            webOrigin: __CENTS_WEB_ORIGIN__,
            version: extensionVersion(),
        };
    }
    if (message.type === "PAIR") {
        return pairWithCode(message.code);
    }
    if (message.type === "HEARTBEAT") {
        const browser = await sendHeartbeat();
        return {
            ok: true,
            browser,
            webOrigin: __CENTS_WEB_ORIGIN__,
            version: extensionVersion(),
        };
    }
    return { ok: false, error: "Unsupported message." };
}

chrome.runtime.onInstalled.addListener(() => {
    void readPairing().then((pairing) => {
        if (pairing) {
            return scheduleHeartbeat().then(() => sendHeartbeat());
        }
        return undefined;
    });
});

chrome.runtime.onStartup.addListener(() => {
    void readPairing().then((pairing) => {
        if (pairing) {
            return scheduleHeartbeat().then(() => sendHeartbeat());
        }
        return undefined;
    });
});

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === heartbeatAlarm) {
        void sendHeartbeat();
    }
});

chrome.runtime.onMessage.addListener((message: ExtensionRequest, _sender, sendResponse) => {
    void handleMessage(message).then(sendResponse);
    return true;
});
