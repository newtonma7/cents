"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "cn";
import { BarChart3, PiggyBank, Settings, Tag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "./api";

type PageData<T> =
    | { kind: "loading" }
    | { kind: "ready"; value: T }
    | { kind: "missing" }
    | { kind: "error" };

export function usePageData<T>(load: () => Promise<T>): PageData<T> {
    const [state, setState] = useState<PageData<T>>({ kind: "loading" });

    useEffect(() => {
        let active = true;
        load().then((value) => {
            if (active) {
                setState({ kind: "ready", value });
            }
        }).catch((error: unknown) => {
            if (!active) {
                return;
            }
            if (error instanceof ApiError && error.status === 401) {
                window.location.replace("/");
                return;
            }
            setState({
                kind: error instanceof ApiError && error.status === 404
                    ? "missing"
                    : "error",
            });
        });
        return () => {
            active = false;
        };
    }, [load]);

    return state;
}

export function ShellSkeleton({
    canvasClassName,
    mainClassName,
    children,
}: {
    canvasClassName?: string;
    mainClassName?: string;
    children: ReactNode;
}) {
    return (
        <div className="flex min-h-screen bg-background text-foreground">
            <aside
                aria-label="Primary"
                className={cn(
                    "hidden w-56 shrink-0 flex-col border-r border-sidebar-border",
                    "bg-sidebar md:flex",
                )}
            >
                <div className="flex h-16 items-center px-5">
                    <Link
                        href="/listings"
                        className="inline-flex items-center gap-2.5 text-foreground no-underline"
                    >
                        <PiggyBank className="size-5 stroke-[2]" aria-hidden="true" />
                        <span className="brutal-brand text-xl">cents</span>
                    </Link>
                </div>

                <nav className="flex flex-1 flex-col gap-1 px-3 py-2">
                    <Link
                        href="/listings"
                        className={cn(
                            "flex items-center gap-2.5 rounded-[10px] border border-[#171717]",
                            "bg-white px-3 py-2 text-sm font-medium text-foreground",
                            "no-underline shadow-[2px_2px_0_#ffd1e6]",
                        )}
                    >
                        <Tag className="size-4" aria-hidden="true" />
                        <span>Listings</span>
                    </Link>
                    <span
                        aria-disabled="true"
                        className={cn(
                            "flex cursor-not-allowed items-center justify-between",
                            "rounded-[10px] px-3 py-2 text-sm text-muted-foreground/60",
                            "select-none",
                        )}
                    >
                        <span className="flex items-center gap-2.5">
                            <BarChart3 className="size-4" aria-hidden="true" />
                            <span>Analytics</span>
                        </span>
                        <span
                            className={cn(
                                "rounded-full bg-[#eceae8] px-1.5 py-0.5 font-mono text-[10px]",
                                "text-neutral-500",
                            )}
                        >
                            soon
                        </span>
                    </span>
                </nav>

                <div className="p-3">
                    <Link
                        href="/account/password"
                        className={cn(
                            "flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm",
                            "font-medium text-muted-foreground no-underline",
                            "hover:bg-sidebar-accent hover:text-foreground",
                        )}
                    >
                        <Settings className="size-4" aria-hidden="true" />
                        <span>Settings</span>
                    </Link>
                </div>
            </aside>

            <div className={cn("flex min-w-0 flex-1 flex-col", canvasClassName)}>
                <header
                    className={cn(
                        "flex h-16 shrink-0 items-center justify-between",
                        "border-b border-border bg-background px-5",
                        "md:justify-end md:px-10",
                    )}
                >
                    <Link
                        href="/listings"
                        className={cn(
                            "inline-flex items-center gap-2 text-foreground",
                            "no-underline md:hidden",
                        )}
                    >
                        <PiggyBank className="size-5 stroke-[2]" aria-hidden="true" />
                        <span className="brutal-brand text-xl">cents</span>
                    </Link>
                    <div
                        aria-hidden="true"
                        className="size-9 rounded-full border border-neutral-300 bg-[#e8e6e5]"
                    />
                </header>

                <main
                    className={cn(
                        "mx-auto w-full flex-1",
                        mainClassName ?? "max-w-6xl px-5 py-8 md:px-10 md:py-9",
                    )}
                >
                    {children}
                </main>
            </div>
        </div>
    );
}

export function PageNotice({
    kind,
}: {
    kind: "loading" | "missing" | "error";
}) {
    return (
        <ShellSkeleton>
            {kind === "loading" ? (
                <div className="space-y-6" aria-busy="true">
                    <p role="status" className="sr-only">Loading…</p>
                    <div className="space-y-2">
                        <div className="h-8 w-40 rounded-lg bg-neutral-100" />
                        <div className="h-4 w-64 rounded-md bg-neutral-100" />
                    </div>
                    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                        {[0, 1, 2, 3].map((item) => (
                            <div
                                key={item}
                                className="h-24 rounded-xl border border-border bg-white"
                            />
                        ))}
                    </div>
                </div>
            ) : kind === "missing" ? (
                <div className="py-12">
                    <h1 className="m-0 font-mono text-2xl font-bold tracking-tight">
                        This page could not be found.
                    </h1>
                </div>
            ) : (
                <div className="space-y-4 py-12">
                    <p role="alert" className="m-0 text-sm text-muted-foreground">
                        We could not load this page. Try again.
                    </p>
                    <Button variant="outline" onClick={() => window.location.reload()}>
                        Try again
                    </Button>
                </div>
            )}
        </ShellSkeleton>
    );
}
