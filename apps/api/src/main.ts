import { createServer, type Server } from "node:http";
import { Data, Effect } from "effect";
import { createApp } from "./app.js";
import { readConfig } from "./config.js";

class ServerListenError extends Data.TaggedError("ServerListenError")<{
    readonly message: string;
}> {}

const program = Effect.scoped(Effect.gen(function* () {
    const config = yield* readConfig(process.env);
    yield* Effect.acquireRelease(
        Effect.callback<Server, ServerListenError>((resume) => {
            const server = createServer({ maxHeaderSize: 16 * 1024 }, createApp(config));
            server.requestTimeout = 30_000;
            server.headersTimeout = 20_000;
            const onListening = () => {
                server.off("error", onError);
                resume(Effect.succeed(server));
            };
            const onError = (error: NodeJS.ErrnoException) => {
                server.off("listening", onListening);
                const code = typeof error.code === "string" ? error.code : undefined;
                resume(Effect.fail(new ServerListenError({
                    message: code
                        ? `API server failed to listen on port ${config.port} (${code}).`
                        : `API server failed to listen on port ${config.port}.`,
                })));
            };
            server.once("listening", onListening);
            server.once("error", onError);
            server.listen(config.port);
            return Effect.sync(() => {
                server.off("listening", onListening);
                server.off("error", onError);
                server.close();
            });
        }),
        (server) => Effect.callback<void>((resume) => {
            const timer = setTimeout(() => {
                server.closeAllConnections();
            }, 5000);
            timer.unref();
            server.close(() => {
                clearTimeout(timer);
                resume(Effect.void);
            });
            return Effect.sync(() => {
                clearTimeout(timer);
            });
        }),
    );
    yield* Effect.callback<void>((resume) => {
        const onSignal = () => {
            process.off("SIGINT", onSignal);
            process.off("SIGTERM", onSignal);
            resume(Effect.void);
        };
        process.once("SIGINT", onSignal);
        process.once("SIGTERM", onSignal);
        return Effect.sync(() => {
            process.off("SIGINT", onSignal);
            process.off("SIGTERM", onSignal);
        });
    });
})).pipe(
    Effect.catchTags({
        InvalidApiConfig: (error) => Effect.sync(() => {
            process.stderr.write(`${error.message}\n`);
            process.exitCode = 1;
        }),
        ServerListenError: (error) => Effect.sync(() => {
            process.stderr.write(`${error.message}\n`);
            process.exitCode = 1;
        }),
    }),
);

void Effect.runPromise(program);
