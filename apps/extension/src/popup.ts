import type { PairedBrowser } from "@cents/contracts";

type StatusResponse =
    | { ok: true; browser: PairedBrowser | null; webOrigin: string; version: string }
    | { ok: false; error: string };

const root = document.getElementById("app") as HTMLElement;

function formatTime(iso: string): string {
    return new Date(iso).toLocaleString(undefined, {
        dateStyle: "short",
        timeStyle: "short",
    });
}

function send(message: Record<string, unknown>): Promise<StatusResponse> {
    return new Promise((resolve) => {
        chrome.runtime.sendMessage(message, (response: StatusResponse | undefined) => {
            if (chrome.runtime.lastError || !response) {
                resolve({ ok: false, error: "Extension background worker is unavailable." });
                return;
            }
            resolve(response);
        });
    });
}

function render(
    state: { browser: PairedBrowser | null; webOrigin: string; version: string },
    error = "",
) {
    root.textContent = "";

    const header = document.createElement("header");
    header.className = "header";
    const brand = document.createElement("span");
    brand.className = "brand";
    brand.textContent = "cents";
    const badge = document.createElement("span");
    badge.className = state.browser ? "badge connected" : "badge";
    badge.textContent = state.browser ? "CONNECTED" : "UNPAIRED";
    header.append(brand, badge);
    root.append(header);

    if (error) {
        const alert = document.createElement("p");
        alert.className = "error";
        alert.textContent = error;
        root.append(alert);
    }

    if (state.browser) {
        const meta = document.createElement("dl");
        meta.className = "meta";
        const entries: Array<[string, string]> = [
            ["Browser", state.browser.label],
            ["Version", state.browser.extensionVersion],
            ["Last seen", formatTime(state.browser.lastSeenAt)],
        ];
        for (const [label, value] of entries) {
            const dt = document.createElement("dt");
            dt.textContent = label;
            const dd = document.createElement("dd");
            dd.textContent = value;
            meta.append(dt, dd);
        }
        root.append(meta);

        const actions = document.createElement("div");
        actions.className = "actions";

        const checkBtn = document.createElement("button");
        checkBtn.type = "button";
        checkBtn.className = "btn";
        checkBtn.textContent = "Check connection";
        checkBtn.addEventListener("click", () => {
            checkBtn.disabled = true;
            void send({ type: "HEARTBEAT" }).then((res) => {
                if (res.ok) {
                    render(res);
                } else {
                    render(state, res.error);
                }
            });
        });

        const manageBtn = document.createElement("button");
        manageBtn.type = "button";
        manageBtn.className = "btn secondary";
        manageBtn.textContent = "Manage in Cents";
        manageBtn.addEventListener("click", () => {
            void chrome.tabs.create({ url: `${state.webOrigin}/account/browser` });
        });

        actions.append(checkBtn, manageBtn);
        root.append(actions);
        return;
    }

    const intro = document.createElement("p");
    intro.className = "copy";
    intro.textContent = "Connect this Chrome profile to your Cents account.";
    root.append(intro);

    const signInBtn = document.createElement("button");
    signInBtn.type = "button";
    signInBtn.className = "btn primary";
    signInBtn.textContent = "Sign in to Cents";
    signInBtn.addEventListener("click", () => {
        void chrome.tabs.create({ url: `${state.webOrigin}/account/browser?connect=1` });
    });
    root.append(signInBtn);

    const details = document.createElement("details");
    details.className = "manual";
    const summary = document.createElement("summary");
    summary.textContent = "Enter manual pairing code";
    details.append(summary);

    const form = document.createElement("form");
    form.className = "manual-form";
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "XXXX-XXXX";
    input.maxLength = 16;
    input.required = true;
    input.autocomplete = "off";

    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "btn";
    submit.textContent = "Pair";

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        submit.disabled = true;
        void send({ type: "PAIR", code: input.value }).then((res) => {
            if (res.ok) {
                render(res);
            } else {
                render(state, res.error);
            }
        });
    });

    form.append(input, submit);
    details.append(form);
    root.append(details);
}

void send({ type: "GET_STATUS" }).then((initial) => {
    if (!initial.ok) {
        render(
            {
                browser: null,
                webOrigin: __CENTS_WEB_ORIGIN__,
                version: chrome.runtime.getManifest().version,
            },
            initial.error,
        );
        return;
    }
    render(initial);
    if (initial.browser) {
        void send({ type: "HEARTBEAT" }).then((refreshed) => {
            if (refreshed.ok) {
                render(refreshed);
            }
        });
    }
});
