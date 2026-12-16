"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Check, ChevronDown, ChevronRight, Copy, Globe, RefreshCw, Unlink } from "lucide-react";
import type { PairedBrowser, PairingCodeResponse, Seller } from "@cents/contracts";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import {
    ApiError,
    createPairingCode,
    getPairedBrowser,
    revokePairedBrowser,
    session,
} from "@/lib/api";

function formatTimestamp(iso: string): string {
    return new Date(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "medium",
    });
}

function formatCountdown(ms: number): string {
    if (ms <= 0) {
        return "Expired";
    }
    const totalSeconds = Math.ceil(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export default function PairedBrowserPage() {
    const [seller, setSeller] = useState<Seller | null>(null);
    const [browser, setBrowser] = useState<PairedBrowser | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [actionError, setActionError] = useState("");
    const [statusMessage, setStatusMessage] = useState("");
    const [extensionVersion, setExtensionVersion] = useState<string | null>(null);
    const [connecting, setConnecting] = useState(false);
    const [unpairOpen, setUnpairOpen] = useState(false);
    const [unpairing, setUnpairing] = useState(false);
    const [manualOpen, setManualOpen] = useState(false);
    const [generatingCode, setGeneratingCode] = useState(false);
    const [pairingCode, setPairingCode] = useState<PairingCodeResponse | null>(null);
    const [nowMs, setNowMs] = useState(() => Date.now());
    const [copied, setCopied] = useState(false);
    const [refreshing, setRefreshing] = useState(false);

    const autoConnectTriggered = useRef(false);
    const pendingPairId = useRef<string | null>(null);
    const pendingPairTimer = useRef<number | null>(null);
    const previousBrowserId = useRef<string | null>(null);

    const refreshBrowser = useCallback(async (quiet = false) => {
        if (!quiet) {
            setRefreshing(true);
        }
        try {
            const { browser: next } = await getPairedBrowser();
            setBrowser(next);
            if (next && next.id !== previousBrowserId.current) {
                setPairingCode(null);
            }
            previousBrowserId.current = next?.id ?? null;
        } catch (error: unknown) {
            if (error instanceof ApiError && error.status === 401) {
                const nextPath = encodeURIComponent(
                    window.location.pathname + window.location.search,
                );
                window.location.replace(`/login?next=${nextPath}`);
                return;
            }
            if (!quiet) {
                setActionError("Could not refresh paired browser status.");
            }
        } finally {
            if (!quiet) {
                setRefreshing(false);
            }
        }
    }, []);

    useEffect(() => {
        let active = true;
        Promise.all([session(), getPairedBrowser()])
            .then(([{ seller: currentSeller }, { browser: currentBrowser }]) => {
                if (!active) {
                    return;
                }
                setSeller(currentSeller);
                setBrowser(currentBrowser);
                previousBrowserId.current = currentBrowser?.id ?? null;
                setLoading(false);
            })
            .catch((error: unknown) => {
                if (!active) {
                    return;
                }
                if (error instanceof ApiError && error.status === 401) {
                    const nextPath = encodeURIComponent(
                        window.location.pathname + window.location.search,
                    );
                    window.location.replace(`/login?next=${nextPath}`);
                    return;
                }
                setLoadError("We could not load your paired browser settings. Try again.");
                setLoading(false);
            });
        return () => {
            active = false;
        };
    }, []);

    const connectExtension = useCallback(async () => {
        setConnecting(true);
        setActionError("");
        setStatusMessage("");
        try {
            const generated = await createPairingCode();
            const requestId = crypto.randomUUID();
            pendingPairId.current = requestId;
            if (pendingPairTimer.current !== null) {
                window.clearTimeout(pendingPairTimer.current);
            }
            pendingPairTimer.current = window.setTimeout(() => {
                if (pendingPairId.current === requestId) {
                    pendingPairId.current = null;
                    setConnecting(false);
                    setActionError(
                        "The Cents extension did not respond. Try again or use a manual code.",
                    );
                }
            }, 15_000);
            window.postMessage(
                {
                    source: "cents-web",
                    type: "CENTS_EXT_PAIR",
                    code: generated.code,
                    requestId,
                },
                window.location.origin,
            );
        } catch {
            setConnecting(false);
            setActionError("Could not generate a pairing code. Try again.");
        }
    }, []);

    useEffect(() => {
        function handleMessage(event: MessageEvent) {
            if (event.source !== window || event.origin !== window.location.origin) {
                return;
            }
            const data = event.data;
            if (!data || typeof data !== "object" || data.source !== "cents-extension") {
                return;
            }
            if (data.type === "CENTS_EXT_PONG" || data.type === "CENTS_EXT_READY") {
                const version = typeof data.version === "string" ? data.version : "0.1.0";
                setExtensionVersion(version);
                return;
            }
            if (data.type === "CENTS_EXT_PAIR_RESULT" && data.requestId === pendingPairId.current) {
                pendingPairId.current = null;
                if (pendingPairTimer.current !== null) {
                    window.clearTimeout(pendingPairTimer.current);
                    pendingPairTimer.current = null;
                }
                setConnecting(false);
                if (data.ok) {
                    setStatusMessage("This browser is now paired with your Cents account.");
                    setPairingCode(null);
                    const url = new URL(window.location.href);
                    if (url.searchParams.has("connect")) {
                        url.searchParams.delete("connect");
                        window.history.replaceState({}, "", url.pathname + url.search);
                    }
                    void refreshBrowser(true);
                } else {
                    const message = typeof data.error === "string" && data.error
                        ? data.error
                        : "Could not pair this browser. Try again.";
                    setActionError(message);
                }
            }
        }

        window.addEventListener("message", handleMessage);
        window.postMessage(
            { source: "cents-web", type: "CENTS_EXT_PING" },
            window.location.origin,
        );
        const retryTimer = window.setTimeout(() => {
            window.postMessage(
                { source: "cents-web", type: "CENTS_EXT_PING" },
                window.location.origin,
            );
        }, 400);
        return () => {
            window.removeEventListener("message", handleMessage);
            window.clearTimeout(retryTimer);
            if (pendingPairTimer.current !== null) {
                window.clearTimeout(pendingPairTimer.current);
            }
        };
    }, [refreshBrowser]);

    useEffect(() => {
        if (!seller || !extensionVersion || autoConnectTriggered.current) {
            return;
        }
        const params = new URLSearchParams(window.location.search);
        if (params.get("connect") !== "1") {
            return;
        }
        autoConnectTriggered.current = true;
        const timer = window.setTimeout(() => {
            void connectExtension();
        }, 0);
        return () => {
            window.clearTimeout(timer);
        };
    }, [seller, extensionVersion, connectExtension]);

    useEffect(() => {
        if (!seller) {
            return;
        }
        const intervalMs = pairingCode ? 3_000 : 15_000;
        const id = window.setInterval(() => {
            void refreshBrowser(true);
        }, intervalMs);
        return () => {
            window.clearInterval(id);
        };
    }, [seller, pairingCode, refreshBrowser]);

    useEffect(() => {
        if (!pairingCode) {
            return;
        }
        const id = window.setInterval(() => {
            setNowMs(Date.now());
        }, 1_000);
        return () => {
            window.clearInterval(id);
        };
    }, [pairingCode]);

    async function handleGenerateManualCode() {
        setGeneratingCode(true);
        setActionError("");
        setStatusMessage("");
        setCopied(false);
        try {
            const created = await createPairingCode();
            setPairingCode(created);
            setNowMs(Date.now());
        } catch {
            setActionError("Could not generate a pairing code. Try again.");
        } finally {
            setGeneratingCode(false);
        }
    }

    async function handleCopyCode() {
        if (!pairingCode) {
            return;
        }
        try {
            await navigator.clipboard.writeText(pairingCode.code);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2_000);
        } catch {
            setActionError("Could not copy the code to your clipboard.");
        }
    }

    async function handleUnpair() {
        setUnpairing(true);
        setActionError("");
        setStatusMessage("");
        try {
            await revokePairedBrowser();
            setBrowser(null);
            previousBrowserId.current = null;
            setUnpairOpen(false);
            setStatusMessage("Paired browser disconnected.");
        } catch {
            setActionError("Could not unpair this browser. Try again.");
        } finally {
            setUnpairing(false);
        }
    }

    if (loading) {
        return (
            <main className="mx-auto max-w-3xl px-5 py-12 font-mono text-sm text-muted-foreground">
                Loading paired browser…
            </main>
        );
    }

    if (loadError || !seller) {
        return (
            <main className="mx-auto max-w-3xl px-5 py-12">
                <p role="alert" className="text-sm font-medium text-destructive">
                    {loadError || "We could not load your account."}
                </p>
            </main>
        );
    }

    const remainingMs = pairingCode
        ? new Date(pairingCode.expiresAt).getTime() - nowMs
        : 0;

    return (
        <AppShell seller={seller} activeNav="browser" mainClassName="max-w-3xl px-5 py-8 md:px-10">
            <div className="flex flex-col gap-6">
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <p
                            className={cn(
                                "font-mono text-xs uppercase tracking-wider",
                                "text-muted-foreground",
                            )}
                        >
                            Paired Browser
                        </p>
                        <h1 className="mt-1 font-mono text-2xl font-semibold tracking-tight">
                            Chrome extension connection
                        </h1>
                        <p className="mt-1 text-sm text-muted-foreground">
                            Connect the Chrome profile that holds your Depop and Facebook
                            Marketplace sessions. Only one browser is active at a time.
                        </p>
                    </div>
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={refreshing}
                        onClick={() => void refreshBrowser(false)}
                    >
                        <RefreshCw
                            className={refreshing ? "animate-spin" : undefined}
                            aria-hidden="true"
                        />
                        <span>Refresh</span>
                    </Button>
                </div>

                {statusMessage ? (
                    <div
                        role="status"
                        className="border border-[#171717] bg-[#ffd1e6]/40 px-4 py-3 text-sm"
                    >
                        {statusMessage}
                    </div>
                ) : null}

                {actionError ? (
                    <div
                        role="alert"
                        className={cn(
                            "border border-destructive bg-destructive/10 px-4 py-3",
                            "text-sm text-destructive",
                        )}
                    >
                        {actionError}
                    </div>
                ) : null}

                <Card className="rounded-none border-[#171717] shadow-none">
                    <CardHeader className="flex flex-row items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                            <Globe className="size-5 shrink-0" aria-hidden="true" />
                            <div>
                                <CardTitle className="font-mono text-base">
                                    Connection status
                                </CardTitle>
                                <CardDescription>
                                    Active Paired Browser authorized for your account
                                </CardDescription>
                            </div>
                        </div>
                        <Badge
                            variant={browser ? "default" : "outline"}
                            className="rounded-none font-mono uppercase"
                        >
                            {browser ? "Connected" : "Not connected"}
                        </Badge>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                        {browser ? (
                            <>
                                <dl
                                    className={cn(
                                        "grid grid-cols-1 gap-3 border-t border-border pt-4",
                                        "text-sm sm:grid-cols-2",
                                    )}
                                >
                                    <div>
                                        <dt
                                            className={cn(
                                                "font-mono text-xs uppercase",
                                                "text-muted-foreground",
                                            )}
                                        >
                                            Browser
                                        </dt>
                                        <dd
                                            className="mt-0.5 font-medium"
                                            data-testid="browser-label"
                                        >
                                            {browser.label}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt
                                            className={cn(
                                                "font-mono text-xs uppercase",
                                                "text-muted-foreground",
                                            )}
                                        >
                                            Extension version
                                        </dt>
                                        <dd
                                            className="mt-0.5 font-mono"
                                            data-testid="browser-version"
                                        >
                                            {browser.extensionVersion}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt
                                            className={cn(
                                                "font-mono text-xs uppercase",
                                                "text-muted-foreground",
                                            )}
                                        >
                                            Paired
                                        </dt>
                                        <dd className="mt-0.5">
                                            {formatTimestamp(browser.pairedAt)}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt
                                            className={cn(
                                                "font-mono text-xs uppercase",
                                                "text-muted-foreground",
                                            )}
                                        >
                                            Last seen
                                        </dt>
                                        <dd className="mt-0.5" data-testid="browser-last-seen">
                                            {formatTimestamp(browser.lastSeenAt)}
                                        </dd>
                                    </div>
                                </dl>

                                <div
                                    className={cn(
                                        "flex items-center justify-end",
                                        "border-t border-border pt-4",
                                    )}
                                >
                                    <Dialog open={unpairOpen} onOpenChange={setUnpairOpen}>
                                        <DialogTrigger
                                            render={
                                                <Button variant="destructive" size="sm">
                                                    <Unlink aria-hidden="true" />
                                                    <span>Unpair browser</span>
                                                </Button>
                                            }
                                        />
                                        <DialogContent>
                                            <DialogHeader>
                                                <DialogTitle>Unpair this browser?</DialogTitle>
                                                <DialogDescription>
                                                    This immediately revokes the token for{" "}
                                                    <strong>{browser.label}</strong>. You can
                                                    pair again at any time.
                                                </DialogDescription>
                                            </DialogHeader>
                                            <DialogFooter>
                                                <Button
                                                    variant="outline"
                                                    disabled={unpairing}
                                                    onClick={() => setUnpairOpen(false)}
                                                >
                                                    Cancel
                                                </Button>
                                                <Button
                                                    variant="destructive"
                                                    disabled={unpairing}
                                                    onClick={() => void handleUnpair()}
                                                >
                                                    {unpairing ? "Unpairing…" : "Confirm unpair"}
                                                </Button>
                                            </DialogFooter>
                                        </DialogContent>
                                    </Dialog>
                                </div>
                            </>
                        ) : (
                            <p
                                className={cn(
                                    "border-t border-border pt-4 text-sm",
                                    "text-muted-foreground",
                                )}
                            >
                                No Chrome profile is paired yet. Connect this browser below to
                                start publishing listings.
                            </p>
                        )}
                    </CardContent>
                </Card>

                <Card className="rounded-none border-[#171717] shadow-none">
                    <CardHeader>
                        <CardTitle className="font-mono text-base">
                            {browser ? "Replace or reconnect browser" : "Connect your browser"}
                        </CardTitle>
                        <CardDescription>
                            Connecting a new browser automatically revokes any previously paired
                            browser.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-5">
                        {extensionVersion ? (
                            <div
                                className={cn(
                                    "flex flex-wrap items-center justify-between gap-4",
                                    "border border-[#171717] bg-white p-4",
                                )}
                            >
                                <div>
                                    <p
                                        className={cn(
                                            "font-mono text-xs uppercase",
                                            "text-muted-foreground",
                                        )}
                                    >
                                        Extension detected (v{extensionVersion})
                                    </p>
                                    <p className="mt-0.5 text-sm">
                                        Pair this Chrome profile in one click without copying codes.
                                    </p>
                                </div>
                                <Button
                                    disabled={connecting}
                                    onClick={() => void connectExtension()}
                                    className="rounded-none font-mono"
                                >
                                    {connecting
                                        ? "Connecting…"
                                        : browser
                                            ? "Reconnect this browser"
                                            : "Connect this browser"}
                                </Button>
                            </div>
                        ) : (
                            <p className="text-sm text-muted-foreground">
                                Cents extension was not detected in this browser. Install or enable
                                the unpacked Chrome extension in your Chrome profile, then reload
                                this page—or pair with a manual code below.
                            </p>
                        )}

                        <div className="border-t border-border pt-4">
                            <button
                                type="button"
                                aria-expanded={manualOpen}
                                onClick={() => setManualOpen((open) => !open)}
                                className={cn(
                                    "inline-flex cursor-pointer items-center gap-1.5",
                                    "font-mono text-xs uppercase tracking-wide",
                                    "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                {manualOpen ? (
                                    <ChevronDown className="size-4" aria-hidden="true" />
                                ) : (
                                    <ChevronRight className="size-4" aria-hidden="true" />
                                )}
                                <span>Manual pairing code</span>
                            </button>

                            {manualOpen ? (
                                <div className="mt-4 flex flex-col gap-3">
                                    <p className="text-sm text-muted-foreground">
                                        Generate a single-use code valid for 5 minutes and enter it
                                        in the Cents extension popup.
                                    </p>
                                    <div className="flex flex-wrap items-center gap-3">
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            disabled={generatingCode}
                                            onClick={() => void handleGenerateManualCode()}
                                            className="rounded-none font-mono"
                                        >
                                            {generatingCode
                                                ? "Generating…"
                                                : pairingCode
                                                    ? "Generate new code"
                                                    : "Generate pairing code"}
                                        </Button>
                                    </div>

                                    {pairingCode ? (
                                        <div
                                            className={cn(
                                                "flex flex-wrap items-center justify-between gap-4",
                                                "border border-[#171717] bg-white p-4",
                                            )}
                                        >
                                            <div>
                                                <p
                                                    data-testid="manual-pairing-code"
                                                    className={cn(
                                                        "font-mono text-2xl font-semibold",
                                                        "tracking-widest",
                                                    )}
                                                >
                                                    {pairingCode.code}
                                                </p>
                                                <p
                                                    data-testid="pairing-code-countdown"
                                                    className={cn(
                                                        "mt-1 font-mono text-xs",
                                                        "text-muted-foreground",
                                                    )}
                                                >
                                                    {remainingMs > 0
                                                        ? `Expires in `
                                                            + formatCountdown(remainingMs)
                                                        : "Expired — generate a new code"}
                                                </p>
                                            </div>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => void handleCopyCode()}
                                                className="rounded-none font-mono"
                                            >
                                                {copied ? (
                                                    <>
                                                        <Check aria-hidden="true" />
                                                        <span>Copied</span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <Copy aria-hidden="true" />
                                                        <span>Copy code</span>
                                                    </>
                                                )}
                                            </Button>
                                        </div>
                                    ) : null}
                                </div>
                            ) : null}
                        </div>
                    </CardContent>
                </Card>
            </div>
        </AppShell>
    );
}
