"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { cn } from "cn";
import { KeyRound } from "lucide-react";
import type { Seller } from "@cents/contracts";
import { AppShell } from "@/components/app-shell";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, changePassword, logout, session } from "@/lib/api";

type RequestState =
    | { kind: "idle" }
    | { kind: "submitting" }
    | { kind: "success" }
    | { kind: "error"; message: string; reauthentication: boolean };

type LogoutState = "idle" | "submitting" | "error";

export default function PasswordSettingsPage() {
    const [seller, setSeller] = useState<Seller | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadingError, setLoadingError] = useState(false);
    const [state, setState] = useState<RequestState>({ kind: "idle" });
    const [logoutState, setLogoutState] = useState<LogoutState>("idle");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");

    useEffect(() => {
        let active = true;
        session().then(({ seller: currentSeller }) => {
            if (active) {
                setSeller(currentSeller);
                setLoading(false);
            }
        }).catch((error: unknown) => {
            if (!active) {
                return;
            }
            if (error instanceof ApiError && error.status === 401) {
                window.location.replace("/login");
            } else {
                setLoadingError(true);
                setLoading(false);
            }
        });
        return () => {
            active = false;
        };
    }, []);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (
            state.kind === "submitting"
            || password.length < 12
            || password.length > 1024
            || password !== confirmPassword
        ) {
            return;
        }
        setState({ kind: "submitting" });
        const result = await changePassword({ password, confirmPassword });
        if (result.kind === "password-updated") {
            setPassword("");
            setConfirmPassword("");
            setState({ kind: "success" });
        } else {
            setState({
                kind: "error",
                message: result.message,
                reauthentication: result.reauthentication,
            });
        }
    }

    async function signOut(destination: "/" | "/login") {
        setLogoutState("submitting");
        try {
            await logout();
            window.location.replace(destination);
        } catch {
            setLogoutState("error");
        }
    }

    if (loading) {
        return (
            <main className="mx-auto max-w-3xl px-5 py-12 font-mono text-sm text-muted-foreground">
                Loading account security…
            </main>
        );
    }

    if (loadingError || !seller) {
        return (
            <main className="mx-auto max-w-3xl px-5 py-12">
                <p role="alert" className="text-sm font-medium text-destructive">
                    We could not load your account. Try again.
                </p>
            </main>
        );
    }

    const pending = state.kind === "submitting";
    const logoutPending = logoutState === "submitting";
    const formError = state.kind === "error"
        ? state.message
        : state.kind === "idle" && password.length > 0 && password.length < 12
            ? "Use at least 12 characters."
            : state.kind === "idle"
                    && confirmPassword.length > 0
                    && password !== confirmPassword
                ? "The passwords do not match."
                : "";

    return (
        <AppShell seller={seller} activeNav="settings" mainClassName="max-w-3xl px-5 py-8 md:px-10">
            <div className="flex flex-col gap-6">
                <div>
                    <p
                        className={cn(
                            "font-mono text-xs uppercase tracking-wider",
                            "text-muted-foreground",
                        )}
                    >
                        Account security
                    </p>
                    <h1
                        id="password-heading"
                        className="mt-1 font-mono text-2xl font-semibold tracking-tight"
                    >
                        Set or change password
                    </h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Signed in as <strong className="text-foreground">{seller.email}</strong>.
                    </p>
                </div>

                <Card
                    aria-labelledby="password-heading"
                    className="password-card rounded-none border-[#171717] shadow-none"
                >
                    <CardHeader className="flex flex-row items-center gap-3">
                        <KeyRound className="size-5 shrink-0" aria-hidden="true" />
                        <div>
                            <CardTitle className="font-mono text-base">Password</CardTitle>
                            <CardDescription>
                                Use at least 12 characters for password sign-in.
                            </CardDescription>
                        </div>
                    </CardHeader>
                    <CardContent className="border-t border-border pt-6">
                        {state.kind === "success" ? (
                            <div className="flex flex-col gap-4">
                                <p
                                    role="status"
                                    className={cn(
                                        "border border-[#171717] bg-[#ffd1e6]/40 px-4 py-3",
                                        "text-sm font-medium",
                                    )}
                                >
                                    Your password has been updated.
                                </p>
                                <p className="text-sm text-muted-foreground">
                                    Sign out, then sign in with your email and new password.
                                </p>
                                {logoutState === "error" ? (
                                    <p
                                        role="alert"
                                        className={cn(
                                            "border border-destructive bg-destructive/10",
                                            "px-4 py-3 text-sm text-destructive",
                                        )}
                                    >
                                        We could not complete sign out. Try again.
                                    </p>
                                ) : null}
                                <div className="flex flex-wrap items-center gap-3 pt-1">
                                    <Button
                                        disabled={logoutPending}
                                        onClick={() => void signOut("/login")}
                                        type="button"
                                        className="rounded-none font-mono"
                                    >
                                        Sign out and go to password sign-in
                                    </Button>
                                    <Link
                                        href="/listings"
                                        className={cn(
                                            buttonVariants({ variant: "outline" }),
                                            "rounded-none font-mono no-underline",
                                        )}
                                    >
                                        Return to listings
                                    </Link>
                                </div>
                            </div>
                        ) : (
                            <form
                                onSubmit={submit}
                                aria-busy={pending}
                                className="flex flex-col gap-5"
                            >
                                <div className="flex flex-col gap-1.5">
                                    <Label
                                        htmlFor="new-password"
                                        className="font-mono text-xs uppercase"
                                    >
                                        New password
                                    </Label>
                                    <Input
                                        autoComplete="new-password"
                                        disabled={pending}
                                        id="new-password"
                                        maxLength={1024}
                                        minLength={12}
                                        onChange={(event) => setPassword(event.target.value)}
                                        required
                                        type="password"
                                        value={password}
                                        className="rounded-none border-[#171717] bg-white"
                                    />
                                </div>

                                <div className="flex flex-col gap-1.5">
                                    <Label
                                        htmlFor="confirm-password"
                                        className="font-mono text-xs uppercase"
                                    >
                                        Confirm new password
                                    </Label>
                                    <Input
                                        autoComplete="new-password"
                                        disabled={pending}
                                        id="confirm-password"
                                        maxLength={1024}
                                        minLength={12}
                                        onChange={(event) => setConfirmPassword(event.target.value)}
                                        required
                                        type="password"
                                        value={confirmPassword}
                                        className="rounded-none border-[#171717] bg-white"
                                    />
                                </div>

                                {formError ? (
                                    <p
                                        role="alert"
                                        className={cn(
                                            "border border-destructive bg-destructive/10",
                                            "px-4 py-3 text-sm text-destructive",
                                        )}
                                    >
                                        {formError}
                                    </p>
                                ) : null}

                                {logoutState === "error" ? (
                                    <p
                                        role="alert"
                                        className={cn(
                                            "border border-destructive bg-destructive/10",
                                            "px-4 py-3 text-sm text-destructive",
                                        )}
                                    >
                                        We could not complete sign out. Try again.
                                    </p>
                                ) : null}

                                <div
                                    className={cn(
                                        "flex flex-wrap items-center gap-3",
                                        "border-t border-border pt-4",
                                    )}
                                >
                                    <Button
                                        disabled={pending}
                                        type="submit"
                                        className="rounded-none font-mono"
                                    >
                                        {pending ? "Saving…" : "Save password"}
                                    </Button>
                                    {state.kind === "error" && state.reauthentication ? (
                                        <Button
                                            variant="outline"
                                            disabled={logoutPending}
                                            onClick={() => void signOut("/")}
                                            type="button"
                                            className="rounded-none font-mono"
                                        >
                                            Sign out to request a fresh magic link
                                        </Button>
                                    ) : null}
                                    <Link
                                        href="/listings"
                                        className={cn(
                                            buttonVariants({ variant: "outline" }),
                                            "rounded-none font-mono no-underline",
                                        )}
                                    >
                                        Cancel and return to listings
                                    </Link>
                                </div>
                            </form>
                        )}
                    </CardContent>
                </Card>
            </div>
        </AppShell>
    );
}
