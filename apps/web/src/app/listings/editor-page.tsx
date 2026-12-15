"use client";

import { useCallback, type ReactNode } from "react";
import { cn } from "cn";
import { ArrowLeft } from "lucide-react";
import { draftIdSchema, type Seller } from "@cents/contracts";
import { getDraft, session } from "@/lib/api";
import { PageNotice, ShellSkeleton, usePageData } from "@/lib/page-data";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DraftForm } from "./draft-form";

async function loadNewDraft() {
    const { seller } = await session();
    return { seller, id: draftIdSchema.parse(crypto.randomUUID()) };
}

export function NewEditor() {
    const state = usePageData(loadNewDraft);
    if (state.kind === "error" || state.kind === "missing") {
        return <PageNotice kind={state.kind} />;
    }
    if (state.kind !== "ready") {
        return (
            <ShellSkeleton
                mainClassName="max-w-[820px] px-4 pt-5 pb-12 sm:px-8 sm:pt-6 sm:pb-16"
            >
                <a
                    href="/listings"
                    className={cn(
                        "mb-[18px] inline-flex items-center gap-2 text-[13.5px] font-medium",
                        "text-[#3f3f46] no-underline transition-colors hover:text-[#0a0a0a]",
                    )}
                >
                    <ArrowLeft className="size-[15px]" aria-hidden="true" />
                    <span>Back to Listings</span>
                </a>
                <div
                    className={cn(
                        "rounded-[16px] border border-[#e5e5e5] bg-white",
                        "px-[18px] py-[22px] sm:px-9 sm:py-8",
                    )}
                >
                    <p
                        className={cn(
                            "m-0 mb-2 font-mono text-[11px] font-semibold",
                            "tracking-[0.08em] text-[#71717a] uppercase",
                        )}
                    >
                        Listing
                    </p>
                    <h1
                        className={cn(
                            "m-0 font-mono text-[34px] font-bold",
                            "tracking-[-0.04em] leading-[1.1]",
                        )}
                    >
                        Create a Draft
                    </h1>
                    <p className="mt-2 mb-0 text-[14.5px] text-[#71717a]">
                        Add the details and photos for your listing.
                    </p>
                    <fieldset disabled aria-busy="true" className="mt-7 space-y-4 border-0 p-0">
                        <legend className="sr-only">Loading editor…</legend>
                        <div className="flex flex-col gap-1.5">
                            <Label htmlFor="title">Title</Label>
                            <Input id="title" disabled className="h-10" />
                        </div>
                        <Button disabled variant="outline" size="lg">Save Draft</Button>
                    </fieldset>
                </div>
            </ShellSkeleton>
        );
    }
    return (
        <EditorShell seller={state.value.seller} creating>
            <DraftForm mode="create" id={state.value.id} />
        </EditorShell>
    );
}

export function EditEditor({ id }: { id: string }) {
    const load = useCallback(async () => {
        const [{ seller }, { snapshot }] = await Promise.all([session(), getDraft(id)]);
        return { seller, snapshot };
    }, [id]);
    const state = usePageData(load);
    if (state.kind !== "ready") {
        return <PageNotice kind={state.kind} />;
    }
    return (
        <EditorShell seller={state.value.seller} creating={false}>
            <DraftForm key={id} mode="edit" snapshot={state.value.snapshot} />
        </EditorShell>
    );
}

function EditorShell({
    seller,
    creating,
    children,
}: {
    seller: Seller;
    creating: boolean;
    children: ReactNode;
}) {
    return (
        <AppShell
            seller={seller}
            activeNav="listings"
            mainClassName="max-w-[820px] px-4 pt-5 pb-12 sm:px-8 sm:pt-6 sm:pb-16"
        >
            <section aria-labelledby="editor-heading">
                <a
                    href="/listings"
                    className={cn(
                        "mb-[18px] inline-flex items-center gap-2 text-[13.5px] font-medium",
                        "text-[#3f3f46] no-underline transition-colors hover:text-[#0a0a0a]",
                    )}
                >
                    <ArrowLeft className="size-[15px]" aria-hidden="true" />
                    <span>Back to Listings</span>
                </a>

                <div
                    className={cn(
                        "rounded-[16px] border border-[#e5e5e5] bg-white",
                        "px-[18px] py-[22px] sm:px-9 sm:py-8",
                    )}
                >
                    <p
                        className={cn(
                            "m-0 mb-2 font-mono text-[11px] font-semibold",
                            "tracking-[0.08em] text-[#71717a] uppercase",
                        )}
                    >
                        Listing
                    </p>
                    <h1
                        id="editor-heading"
                        className={cn(
                            "m-0 font-mono text-[34px] font-bold tracking-[-0.04em]",
                            "leading-[1.1]",
                        )}
                    >
                        {creating ? "Create a Draft" : "Edit Draft"}
                    </h1>
                    <p className="mt-2 mb-0 text-[14.5px] text-[#71717a]">
                        Add the details and photos for your listing.
                    </p>
                    {children}
                </div>
            </section>
        </AppShell>
    );
}
