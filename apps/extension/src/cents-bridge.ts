const version = chrome.runtime.getManifest().version;

window.postMessage(
    { source: "cents-extension", type: "CENTS_EXT_READY", version },
    window.location.origin,
);

window.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) {
        return;
    }
    const data = event.data;
    if (!data || typeof data !== "object" || data.source !== "cents-web") {
        return;
    }
    if (data.type === "CENTS_EXT_PING") {
        window.postMessage(
            { source: "cents-extension", type: "CENTS_EXT_PONG", version },
            window.location.origin,
        );
        return;
    }
    if (
        data.type === "CENTS_EXT_PAIR"
        && typeof data.code === "string"
        && typeof data.requestId === "string"
    ) {
        const requestId = data.requestId;
        chrome.runtime.sendMessage(
            { type: "PAIR", code: data.code },
            (response?: { ok?: boolean; browser?: unknown; error?: string }) => {
                const runtimeError = chrome.runtime.lastError?.message;
                window.postMessage(
                    {
                        source: "cents-extension",
                        type: "CENTS_EXT_PAIR_RESULT",
                        requestId,
                        ok: Boolean(response?.ok && !runtimeError),
                        browser: response?.browser ?? null,
                        error: runtimeError
                            ?? response?.error
                            ?? "Could not pair this browser.",
                    },
                    window.location.origin,
                );
            },
        );
    }
});
