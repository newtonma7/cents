import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";

const defaultOrigins = ["http://localhost:3000", "http://127.0.0.1:3000"];
const configuredOrigin = process.env.NEXT_PUBLIC_SITE_URL;
const allowedOrigins = configuredOrigin && !defaultOrigins.includes(configuredOrigin)
    ? [...defaultOrigins, configuredOrigin]
    : defaultOrigins;

export default Alchemy.Stack(
    "cents-photos",
    {
        providers: Cloudflare.providers(),
        state: Alchemy.localState(),
    },
    Effect.gen(function* () {
        const photos = yield* Cloudflare.R2.Bucket("ListingPhotos", {
            publicAccess: false,
            cors: [
                {
                    id: "cents-web-uploads",
                    allowedOrigins,
                    allowedMethods: ["GET", "PUT", "HEAD"],
                    allowedHeaders: ["Content-Type"],
                    maxAgeSeconds: 3600,
                },
            ],
        });

        return {
            bucketName: photos.bucketName,
            accountId: photos.accountId,
        };
    }),
);
