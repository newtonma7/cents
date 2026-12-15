import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
    conditions, draftFieldsSchema, draftFormSchema, draftInput, draftInputSchema,
    garmentTypes, packageSizes, publishableDraftFieldsSchema, sizeLabels, sizeSystems,
} from "@cents/contracts";
import { validDraftInput } from "./support/api";

const migrations = [
    "supabase/migrations/20261022000000_create_canonical_listings.sql",
    "supabase/migrations/20261023000000_edit_canonical_listing_drafts.sql",
].map((path) => readFileSync(path, "utf8")).join("\n");

test("form vocabularies match database constraints", () => {
    for (const [column, values] of [
        ["garment_type", garmentTypes], ["size_system", sizeSystems], ["condition", conditions],
    ] satisfies [string, readonly string[]][]) {
        const match = migrations.match(new RegExp(`${column} is null or ${column} in \\(([^)]+)\\)`));
        expect(match, `SQL constraint for ${column}`).not.toBeNull();
        const sqlValues = [...(match?.[1] ?? "").matchAll(/'([^']+)'/g)].map((item) => item[1]);
        expect(sqlValues.sort()).toEqual([...values].sort());
    }
});

test("draft saves allow blank fields while publishable schema requires all 8 core fields", () => {
    for (const field of Object.keys(validDraftInput)) {
        const missing = Object.fromEntries(
            Object.entries(validDraftInput).filter(([name]) => name !== field),
        );
        expect(draftInputSchema.safeParse(missing).success, field).toBe(false);
        expect(draftInputSchema.safeParse({ ...validDraftInput, [field]: null }).success, field)
            .toBe(false);
        for (const value of ["", " \t\n ", "\uFEFF\u202F\t"]) {
            const input = { ...validDraftInput, [field]: value };
            expect(draftInputSchema.safeParse(input).success, field).toBe(true);
            const parsed = draftFormSchema.safeParse(input);
            expect(parsed.success, field).toBe(true);
            if (parsed.success) {
                expect(publishableDraftFieldsSchema.safeParse(parsed.data).success, field)
                    .toBe(false);
            }
        }
    }
    const full = draftFormSchema.parse(validDraftInput);
    expect(publishableDraftFieldsSchema.safeParse(full).success).toBe(true);
});

test("standard size labels and optional package sizes round-trip independently", () => {
    expect(sizeLabels).toEqual(["XS", "S", "M", "L", "XL"]);
    expect(packageSizes).toEqual(["xxs", "xs", "s", "m", "l", "xl"]);
    for (const size_label of sizeLabels) {
        const stored = draftFormSchema.parse({ ...validDraftInput, size_label });
        expect(stored).toMatchObject({ size_label, package_size: null });
        expect(draftInput(stored)).toMatchObject({ size_label, package_size: "" });
    }
    for (const package_size of packageSizes) {
        const stored = draftFormSchema.parse({ ...validDraftInput, package_size });
        expect(stored.package_size).toBe(package_size);
        expect(draftInput(stored).package_size).toBe(package_size);
    }
    expect(draftFormSchema.safeParse({ ...validDraftInput, size_label: "m" }).success).toBe(false);
    expect(draftFormSchema.safeParse({ ...validDraftInput, package_size: "XXL" }).success).toBe(false);
    const stored = draftFormSchema.parse({ ...validDraftInput, package_size: " \t " });
    expect(stored.package_size).toBeNull();
    const withoutPackageSize = Object.fromEntries(
        Object.entries(stored).filter(([name]) => name !== "package_size"),
    );
    expect(draftFieldsSchema.safeParse(withoutPackageSize).success).toBe(false);
});

test("USD strings parse to exact integer cents", () => {
    for (const [price, cents] of [
        ["0", 0], ["0.00", 0], ["0.29", 29], ["0001.1", 110], ["21474836.47", 2147483647],
    ] satisfies [string, number][]) {
        expect(draftFormSchema.parse({ ...validDraftInput, price_usd: price }).price_usd_cents)
            .toBe(cents);
    }
});

test("overlong leading-zero dollar strings are rejected before numeric conversion", () => {
    for (const price_usd of ["000000000", "0".repeat(500_000)]) {
        expect(draftFormSchema.safeParse({ ...validDraftInput, price_usd }).success).toBe(false);
    }
});

test("text limits count codepoints and agree with SQL", () => {
    for (const [field, max] of [
        ["title", 160], ["description", 5000], ["brand", 160],
    ] satisfies [keyof typeof validDraftInput, number][]) {
        expect(migrations).toContain(`char_length(${field}) <= ${max}`);
        expect(draftFormSchema.safeParse({ ...validDraftInput, [field]: "🧥".repeat(max) }).success)
            .toBe(true);
        expect(draftFormSchema.safeParse({ ...validDraftInput, [field]: "🧥".repeat(max + 1) }).success)
            .toBe(false);
    }
});
