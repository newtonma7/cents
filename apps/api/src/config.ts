import { Data, Effect } from "effect";
import { z } from "zod";

export class InvalidApiConfig extends Data.TaggedError("InvalidApiConfig")<{
    readonly message: string;
}> {}

export type R2Config = {
    readonly endpoint: string;
    readonly bucket: string;
    readonly accessKeyId: string;
    readonly secretAccessKey: string;
};

export type ApiConfig = {
    readonly supabaseUrl: string;
    readonly supabaseKey: string;
    readonly webOrigin: string;
    readonly port: number;
    readonly r2: R2Config | null;
};

const httpOriginSchema = z.url().transform((value, ctx) => {
    const url = new URL(value);
    if (
        !["http:", "https:"].includes(url.protocol)
        || url.username
        || url.password
        || url.pathname !== "/"
        || url.search
        || url.hash
    ) {
        ctx.addIssue({ code: "custom", message: "Expected an HTTP origin." });
        return z.NEVER;
    }
    return url.origin;
});

const optionalNonEmpty = z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
);

const configurationSchema = z.object({
    NEXT_PUBLIC_SUPABASE_URL: z.url({ protocol: /^https?$/ }),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
    NEXT_PUBLIC_SITE_URL: httpOriginSchema,
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    R2_ACCOUNT_ID: optionalNonEmpty,
    R2_ENDPOINT: z.preprocess(
        (value) => (value === "" ? undefined : value),
        httpOriginSchema.optional(),
    ),
    R2_BUCKET: optionalNonEmpty,
    R2_ACCESS_KEY_ID: optionalNonEmpty,
    R2_SECRET_ACCESS_KEY: optionalNonEmpty,
}).superRefine((data, ctx) => {
    const hasAnyR2 = Boolean(
        data.R2_ACCOUNT_ID
        || data.R2_ENDPOINT
        || data.R2_BUCKET
        || data.R2_ACCESS_KEY_ID
        || data.R2_SECRET_ACCESS_KEY,
    );
    if (!hasAnyR2) {
        return;
    }
    if (!data.R2_ENDPOINT && !data.R2_ACCOUNT_ID) {
        ctx.addIssue({ code: "custom", path: ["R2_ACCOUNT_ID"], message: "Required" });
    }
    if (!data.R2_BUCKET) {
        ctx.addIssue({ code: "custom", path: ["R2_BUCKET"], message: "Required" });
    }
    if (!data.R2_ACCESS_KEY_ID) {
        ctx.addIssue({ code: "custom", path: ["R2_ACCESS_KEY_ID"], message: "Required" });
    }
    if (!data.R2_SECRET_ACCESS_KEY) {
        ctx.addIssue({ code: "custom", path: ["R2_SECRET_ACCESS_KEY"], message: "Required" });
    }
});

export function readConfig(
    env: NodeJS.ProcessEnv,
): Effect.Effect<ApiConfig, InvalidApiConfig> {
    return Effect.suspend(() => {
        const parsed = configurationSchema.safeParse(env);
        if (!parsed.success) {
            return Effect.fail(new InvalidApiConfig({
                message: "Invalid API configuration. Check required environment variables.",
            }));
        }
        const data = parsed.data;
        const r2: R2Config | null = data.R2_BUCKET
            && data.R2_ACCESS_KEY_ID
            && data.R2_SECRET_ACCESS_KEY
            ? {
                endpoint: data.R2_ENDPOINT
                    ?? `https://${data.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
                bucket: data.R2_BUCKET,
                accessKeyId: data.R2_ACCESS_KEY_ID,
                secretAccessKey: data.R2_SECRET_ACCESS_KEY,
            }
            : null;
        return Effect.succeed({
            supabaseUrl: data.NEXT_PUBLIC_SUPABASE_URL,
            supabaseKey: data.NEXT_PUBLIC_SUPABASE_ANON_KEY,
            webOrigin: data.NEXT_PUBLIC_SITE_URL,
            port: data.PORT,
            r2,
        });
    });
}
