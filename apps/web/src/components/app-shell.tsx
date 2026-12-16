"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "cn";
import { BarChart3, Globe, KeyRound, LogOut, PiggyBank, Settings, Tag } from "lucide-react";
import type { Seller } from "@cents/contracts";
import { logout } from "@/lib/api";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const navLinkBase = "flex items-center gap-2.5 rounded-[10px] border px-3 py-2 text-sm "
    + "transition-[background-color,color,border-color] no-underline";
const navLinkActive = cn(
    navLinkBase,
    "border-[#171717] bg-white font-medium text-foreground shadow-[2px_2px_0_#ffd1e6]",
);
const navLinkIdle = cn(
    navLinkBase,
    "border-transparent font-medium text-muted-foreground hover:bg-sidebar-accent",
    "hover:text-foreground",
);

function sellerInitials(email: string): string {
    const local = email.split("@")[0] ?? "";
    const parts = local.split(/[._-]+/).filter(Boolean);
    if (parts.length >= 2) {
        return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return local.slice(0, 2).toUpperCase() || "??";
}

export function AppShell({
    seller,
    activeNav,
    canvasClassName,
    mainClassName,
    children,
}: {
    seller: Seller;
    activeNav: "listings" | "browser" | "settings";
    canvasClassName?: string;
    mainClassName?: string;
    children: ReactNode;
}) {
    const [logoutPending, setLogoutPending] = useState(false);
    const [logoutError, setLogoutError] = useState(false);

    async function handleLogout() {
        setLogoutPending(true);
        setLogoutError(false);
        try {
            await logout();
            window.location.replace("/");
        } catch {
            setLogoutPending(false);
            setLogoutError(true);
        }
    }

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
                        aria-current={activeNav === "listings" ? "page" : undefined}
                        className={activeNav === "listings" ? navLinkActive : navLinkIdle}
                    >
                        <Tag className="size-4" aria-hidden="true" />
                        <span>Listings</span>
                    </Link>

                    <span
                        aria-disabled="true"
                        className={cn(
                            "flex cursor-not-allowed items-center justify-between",
                            "rounded-lg px-3 py-2 text-sm text-muted-foreground/60 select-none",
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

                <div className="flex flex-col gap-1 p-3">
                    <Link
                        href="/account/browser"
                        aria-current={activeNav === "browser" ? "page" : undefined}
                        className={activeNav === "browser" ? navLinkActive : navLinkIdle}
                    >
                        <Globe className="size-4" aria-hidden="true" />
                        <span>Paired browser</span>
                    </Link>
                    <Link
                        href="/account/password"
                        aria-current={activeNav === "settings" ? "page" : undefined}
                        className={activeNav === "settings" ? navLinkActive : navLinkIdle}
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

                    <DropdownMenu>
                        <DropdownMenuTrigger
                            aria-label="Account menu"
                            className={cn(
                                "cursor-pointer rounded-full bg-transparent p-0 outline-none",
                                "focus-visible:ring-2 focus-visible:ring-ring",
                                "focus-visible:ring-offset-2",
                            )}
                        >
                            <Avatar
                                className={cn(
                                    "transition-[box-shadow,border-color]",
                                    "hover:border-[#171717] hover:shadow-[2px_2px_0_#ffd1e6]",
                                )}
                            >
                                <AvatarFallback>{sellerInitials(seller.email)}</AvatarFallback>
                            </Avatar>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" sideOffset={8} className="w-60">
                            <DropdownMenuGroup>
                                <DropdownMenuLabel className="truncate font-medium text-foreground">
                                    {seller.email}
                                </DropdownMenuLabel>
                            </DropdownMenuGroup>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                render={<Link href="/account/browser" className="no-underline" />}
                            >
                                <Globe aria-hidden="true" />
                                <span>Paired browser</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                render={<Link href="/account/password" className="no-underline" />}
                            >
                                <KeyRound aria-hidden="true" />
                                <span>Change password</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                disabled={logoutPending}
                                onClick={handleLogout}
                            >
                                <LogOut aria-hidden="true" />
                                <span>{logoutPending ? "Signing out…" : "Sign out"}</span>
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </header>

                {logoutError ? (
                    <div
                        role="alert"
                        className={cn(
                            "border-b border-destructive/30 bg-destructive/10 px-5 py-2.5",
                            "text-xs font-medium text-destructive md:px-10",
                        )}
                    >
                        We could not complete sign out. Try again.
                    </div>
                ) : null}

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
