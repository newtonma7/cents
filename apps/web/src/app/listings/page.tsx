"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "cn";
import { ImageIcon, MoreHorizontal, Pencil, Plus, Search } from "lucide-react";
import { garmentTypeLabels, type DraftSummary } from "@cents/contracts";
import { listDrafts, session } from "@/lib/api";
import { PageNotice, usePageData } from "@/lib/page-data";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

async function loadListings() {
    const { seller } = await session();
    const { listings } = await listDrafts();
    return { seller, listings };
}

function formatPrice(cents: number | null): string {
    if (cents === null) {
        return "—";
    }
    const dollars = Math.floor(cents / 100);
    const remainder = cents % 100;
    return remainder === 0
        ? `$${dollars.toLocaleString("en-US")}`
        : `$${dollars.toLocaleString("en-US")}.${String(remainder).padStart(2, "0")}`;
}

function formatSize(listing: DraftSummary): string {
    if (listing.size_system === "One size") {
        return "OS";
    }
    return listing.size_label ?? "—";
}

export default function ListingsPage() {
    const router = useRouter();
    const state = usePageData(loadListings);
    const [tab, setTab] = useState("to-publish");
    const [query, setQuery] = useState("");
    const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

    if (state.kind !== "ready") {
        return <PageNotice kind={state.kind} />;
    }

    const { seller, listings } = state.value;
    const trimmed = query.trim().toLowerCase();
    const filtered = trimmed
        ? listings.filter((listing) =>
            (listing.title ?? "").toLowerCase().includes(trimmed)
            || (listing.description ?? "").toLowerCase().includes(trimmed)
            || (listing.garment_type
                ? garmentTypeLabels[listing.garment_type].toLowerCase().includes(trimmed)
                : false),
        )
        : listings;

    const allSelected = filtered.length > 0
        && filtered.every((listing) => selectedIds.has(listing.id));

    function toggleAll(checked: boolean) {
        setSelectedIds(checked ? new Set(filtered.map((item) => item.id)) : new Set());
    }

    function toggleOne(id: string, checked: boolean) {
        setSelectedIds((current) => {
            const next = new Set(current);
            if (checked) {
                next.add(id);
            } else {
                next.delete(id);
            }
            return next;
        });
    }

    const stats = [
        { label: "Total Items", value: listings.length },
        { label: "To Publish", value: listings.length },
        { label: "Published", value: 0 },
        { label: "Active Sales", value: 0 },
    ];

    const emptyBox = "rounded-xl border border-dashed border-border bg-card px-6 py-16 text-center";

    return (
        <AppShell seller={seller} activeNav="listings">
            <section aria-labelledby="listings-heading" className="space-y-7">
                <div>
                    <h1
                        id="listings-heading"
                        className="m-0 font-mono text-3xl font-bold tracking-[-0.04em]"
                    >
                        Listings
                    </h1>
                    <p className="mt-1.5 mb-0 text-sm text-muted-foreground">
                        Manage and automate your resale listings.
                    </p>
                </div>

                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                    {stats.map((stat) => (
                        <Card key={stat.label} className="gap-0 py-4.5">
                            <CardContent className="space-y-2">
                                <p className="m-0 text-[13px] text-muted-foreground">
                                    {stat.label}
                                </p>
                                <p
                                    className={cn(
                                        "m-0 font-mono text-[28px] font-bold",
                                        "tracking-[-0.04em]",
                                    )}
                                >
                                    {stat.value}
                                </p>
                            </CardContent>
                        </Card>
                    ))}
                </div>

                <Tabs value={tab} onValueChange={setTab} className="gap-4">
                    <div
                        className={cn(
                            "flex flex-col gap-3",
                            "sm:flex-row sm:items-center sm:justify-between",
                        )}
                    >
                        <TabsList variant="line" className="border-b-0">
                            <TabsTrigger value="to-publish">
                                <span>To Publish</span>
                                <Badge
                                    variant={tab === "to-publish" ? "pink" : "secondary"}
                                    className="h-5 px-2 text-[11px]"
                                >
                                    {listings.length}
                                </Badge>
                            </TabsTrigger>
                            <TabsTrigger value="published">
                                <span>Published</span>
                                <Badge
                                    variant={tab === "published" ? "pink" : "secondary"}
                                    className="h-5 px-2 text-[11px]"
                                >
                                    0
                                </Badge>
                            </TabsTrigger>
                        </TabsList>

                        <div className="flex flex-wrap items-center gap-2.5">
                            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                                <Search
                                    aria-hidden="true"
                                    className={cn(
                                        "pointer-events-none absolute top-1/2 left-3 size-4",
                                        "-translate-y-1/2 text-muted-foreground",
                                    )}
                                />
                                <Input
                                    type="search"
                                    value={query}
                                    onChange={(event) => setQuery(event.target.value)}
                                    placeholder="Search items..."
                                    aria-label="Search items"
                                    className="pl-9"
                                />
                            </div>
                            <a
                                href="/listings/new"
                                className={cn(
                                    buttonVariants({ variant: "default" }),
                                    "no-underline",
                                )}
                            >
                                <Plus aria-hidden="true" />
                                <span>Add Items</span>
                            </a>
                        </div>
                    </div>

                    <TabsContent value="to-publish">
                        {listings.length === 0 ? (
                            <div className={emptyBox}>
                                <p className="m-0 text-base font-semibold">
                                    No listings yet.
                                </p>
                                <p className="mt-1.5 mb-5 text-sm text-muted-foreground">
                                    Create your first listing draft to get started.
                                </p>
                                <a
                                    href="/listings/new"
                                    className={cn(
                                        buttonVariants({ variant: "outline" }),
                                        "no-underline",
                                    )}
                                >
                                    <Plus aria-hidden="true" />
                                    <span>Add your first item</span>
                                </a>
                            </div>
                        ) : filtered.length === 0 ? (
                            <div
                                className={cn(
                                    "rounded-xl border border-border bg-card px-6 py-14",
                                    "text-center",
                                )}
                            >
                                <p className="m-0 text-base font-semibold">
                                    No matching items.
                                </p>
                                <p className="mt-1.5 mb-5 text-sm text-muted-foreground">
                                    Try a different search term.
                                </p>
                                <Button variant="outline" onClick={() => setQuery("")}>
                                    Clear search
                                </Button>
                            </div>
                        ) : (
                            <Table aria-label="Listings to publish">
                                <TableHeader>
                                    <TableRow className="hover:bg-transparent">
                                        <TableHead className="w-10 pl-2">
                                            <Checkbox
                                                checked={allSelected}
                                                onCheckedChange={toggleAll}
                                                aria-label="Select all listings"
                                            />
                                        </TableHead>
                                        <TableHead>Item</TableHead>
                                        <TableHead>Category</TableHead>
                                        <TableHead>Price</TableHead>
                                        <TableHead>Platforms</TableHead>
                                        <TableHead>Status</TableHead>
                                        <TableHead className="w-12 pr-2 text-right">
                                            <span className="sr-only">Actions</span>
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {filtered.map((listing) => {
                                        const checked = selectedIds.has(listing.id);
                                        const editHref = `/listings/${listing.id}`;
                                        return (
                                            <TableRow
                                                key={listing.id}
                                                data-state={checked ? "selected" : undefined}
                                                className="cursor-pointer"
                                                onClick={() => router.push(editHref)}
                                            >
                                                <TableCell
                                                    className="pl-2"
                                                    onClick={(event) => event.stopPropagation()}
                                                >
                                                    <Checkbox
                                                        checked={checked}
                                                        onCheckedChange={(value) =>
                                                            toggleOne(listing.id, value)
                                                        }
                                                        aria-label={
                                                            "Select "
                                                            + (listing.title ?? "Untitled draft")
                                                        }
                                                    />
                                                </TableCell>
                                                <TableCell className="whitespace-normal">
                                                    <div className="flex items-center gap-3.5">
                                                        <div
                                                            className={cn(
                                                                "flex size-11 shrink-0",
                                                                "items-center justify-center",
                                                                "overflow-hidden rounded-[10px]",
                                                                "border border-[#e7e5e4]",
                                                                "bg-[#f3f2f1]",
                                                            )}
                                                        >
                                                            {listing.coverPhotoUrl ? (
                                                                // eslint-disable-next-line
                                                                <img
                                                                    src={listing.coverPhotoUrl}
                                                                    alt=""
                                                                    className={cn(
                                                                        "size-full",
                                                                        "object-cover",
                                                                    )}
                                                                />
                                                            ) : (
                                                                <ImageIcon
                                                                    aria-hidden="true"
                                                                    className={cn(
                                                                        "size-4",
                                                                        "text-muted-foreground",
                                                                    )}
                                                                />
                                                            )}
                                                        </div>
                                                        <div className="min-w-0">
                                                            <a
                                                                href={editHref}
                                                                onClick={(event) =>
                                                                    event.stopPropagation()
                                                                }
                                                                className={cn(
                                                                    "block truncate",
                                                                    "font-medium",
                                                                    "text-foreground",
                                                                    "no-underline",
                                                                    "hover:underline",
                                                                )}
                                                            >
                                                                {listing.title ?? "Untitled draft"}
                                                            </a>
                                                            <span
                                                                className={cn(
                                                                    "font-mono text-xs",
                                                                    "text-muted-foreground",
                                                                )}
                                                            >
                                                                {formatSize(listing)}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </TableCell>
                                                <TableCell className="text-muted-foreground">
                                                    {listing.garment_type
                                                        ? garmentTypeLabels[listing.garment_type]
                                                        : "—"}
                                                </TableCell>
                                                <TableCell className="font-mono font-semibold">
                                                    {formatPrice(listing.price_usd_cents)}
                                                </TableCell>
                                                <TableCell className="text-muted-foreground">
                                                    —
                                                </TableCell>
                                                <TableCell>
                                                    <Badge variant="secondary">
                                                        To Publish
                                                    </Badge>
                                                </TableCell>
                                                <TableCell
                                                    className="pr-2 text-right"
                                                    onClick={(event) => event.stopPropagation()}
                                                >
                                                    <DropdownMenu>
                                                        <DropdownMenuTrigger
                                                            render={
                                                                <Button
                                                                    variant="ghost"
                                                                    size="icon-sm"
                                                                    aria-label={`Actions for ${
                                                                        listing.title
                                                                    }`}
                                                                />
                                                            }
                                                        >
                                                            <MoreHorizontal aria-hidden="true" />
                                                        </DropdownMenuTrigger>
                                                        <DropdownMenuContent align="end">
                                                            <DropdownMenuItem
                                                                render={
                                                                    <a
                                                                        href={editHref}
                                                                        className="no-underline"
                                                                    />
                                                                }
                                                            >
                                                                <Pencil aria-hidden="true" />
                                                                <span>Edit</span>
                                                            </DropdownMenuItem>
                                                        </DropdownMenuContent>
                                                    </DropdownMenu>
                                                </TableCell>
                                            </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                        )}
                    </TabsContent>

                    <TabsContent value="published">
                        <div className={emptyBox}>
                            <p className="m-0 text-base font-semibold">
                                No published listings yet.
                            </p>
                            <p className="mt-1.5 mb-0 text-sm text-muted-foreground">
                                Published marketplace listings will appear here once cross-listing
                                is connected.
                            </p>
                        </div>
                    </TabsContent>
                </Tabs>
            </section>
        </AppShell>
    );
}
