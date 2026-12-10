import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const centsPlugin = {
    rules: {
        "no-banner-comments": {
            meta: {
                type: "layout",
                messages: {
                    banner: "Do not block off comments with repeated divider characters.",
                },
            },
            create(context) {
                return {
                    Program() {
                        for (const comment of context.sourceCode.getAllComments()) {
                            const text = comment.type === "Block"
                                ? comment.value.replace(/^\*+|\*+$/g, "")
                                : comment.value;
                            if (/([-=#*~])\1{2,}/.test(text)) {
                                context.report({ loc: comment.loc, messageId: "banner" });
                            }
                        }
                    },
                };
            },
        },
        "no-one-line-control": {
            meta: {
                type: "layout",
                messages: {
                    oneLine: "Do not one-line loops or conditionals.",
                },
            },
            create(context) {
                const check = (node, body) => {
                    if (body && node.loc.start.line === body.loc.end.line) {
                        context.report({ node, messageId: "oneLine" });
                    }
                };
                return {
                    IfStatement(node) {
                        check(node, node.consequent);
                        if (node.alternate && node.alternate.type !== "IfStatement") {
                            if (node.alternate.loc.start.line === node.alternate.loc.end.line) {
                                context.report({ node: node.alternate, messageId: "oneLine" });
                            }
                        }
                    },
                    ForStatement(node) { check(node, node.body); },
                    ForInStatement(node) { check(node, node.body); },
                    ForOfStatement(node) { check(node, node.body); },
                    WhileStatement(node) { check(node, node.body); },
                    DoWhileStatement(node) { check(node, node.body); },
                };
            },
        },
        "no-ui-sdk-as-prop": {
            meta: {
                type: "problem",
                messages: {
                    noAs: "Use the render prop instead of as on @ui-sdk/react components.",
                },
            },
            create(context) {
                const imported = new Set();
                return {
                    ImportDeclaration(node) {
                        if (typeof node.source.value === "string" &&
                            node.source.value.startsWith("@ui-sdk/react/")) {
                            for (const spec of node.specifiers) {
                                imported.add(spec.local.name);
                            }
                        }
                    },
                    JSXOpeningElement(node) {
                        if (node.name.type !== "JSXIdentifier" || !imported.has(node.name.name)) {
                            return;
                        }
                        const asAttr = node.attributes.find(
                            (attr) => attr.type === "JSXAttribute" && attr.name.name === "as",
                        );
                        if (asAttr) {
                            context.report({ node: asAttr, messageId: "noAs" });
                        }
                    },
                };
            },
        },
        "no-index-key": {
            meta: {
                type: "problem",
                messages: {
                    indexKey: "Key JSX lists by a stable value or id, not the array index.",
                },
            },
            create(context) {
                const indexParams = [];
                const mapIndexName = (node) => {
                    const parent = node.parent;
                    if (!parent || parent.type !== "CallExpression" ||
                        parent.callee.type !== "MemberExpression" ||
                        parent.callee.property.name !== "map" ||
                        parent.arguments[0] !== node) {
                        return null;
                    }
                    const param = node.params[1];
                    return param && param.type === "Identifier" ? param.name : null;
                };
                const enterFn = (node) => {
                    const name = mapIndexName(node);
                    if (name) {
                        indexParams.push(name);
                    }
                };
                const exitFn = (node) => {
                    if (mapIndexName(node)) {
                        indexParams.pop();
                    }
                };
                return {
                    ArrowFunctionExpression: enterFn,
                    "ArrowFunctionExpression:exit": exitFn,
                    FunctionExpression: enterFn,
                    "FunctionExpression:exit": exitFn,
                    JSXAttribute(node) {
                        if (node.name.name !== "key" || indexParams.length === 0) {
                            return;
                        }
                        if (node.value && node.value.type === "JSXExpressionContainer" &&
                            node.value.expression.type === "Identifier" &&
                            indexParams.includes(node.value.expression.name)) {
                            context.report({ node, messageId: "indexKey" });
                        }
                    },
                };
            },
        },
    },
};

export default defineConfig([
    ...nextVitals,
    ...nextTs,
    { settings: { next: { rootDir: "apps/web/" } } },
    {
        files: ["apps/**/*.{ts,tsx}", "packages/**/*.{ts,tsx}"],
        plugins: { cents: centsPlugin },
        rules: {
            curly: ["error", "all"],
            "max-statements-per-line": ["error", { max: 1 }],
            "max-len": ["error", { code: 100, ignoreUrls: true, ignoreRegExpLiterals: true }],
            indent: ["error", 4, {
                SwitchCase: 1,
                CallExpression: { arguments: 1 },
                FunctionDeclaration: { parameters: 1 },
                FunctionExpression: { parameters: 1 },
                ArrayExpression: 1,
                ObjectExpression: 1,
                MemberExpression: 1,
                flatTernaryExpressions: false,
            }],
            "cents/no-banner-comments": "error",
            "cents/no-one-line-control": "error",
        },
    },
    {
        files: ["apps/api/**/*.ts"],
        rules: { "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }] },
    },
    {
        files: ["apps/web/**/*.{ts,tsx,js,jsx,mjs}"],
        rules: {
            "no-restricted-imports": ["error", {
                paths: [
                    "server-only", "next/headers", "next/server",
                    {
                        name: "@ui-sdk/react",
                        message: "Import components from @ui-sdk/react/<component> instead of " +
                            "the package root.",
                    },
                ],
                patterns: [
                    {
                        group: [
                            "@supabase/*", "@cents/api", "@cents/api/*",
                            "**/apps/api/**", "**/api/src/**", "**/supabase/**",
                            "@/lib/listings/server",
                        ],
                        message: "Frontend code cannot import backend or Supabase internals.",
                    },
                    {
                        group: ["@ui-sdk/core/internal/*"],
                        message: "Do not import from @ui-sdk/core/internal/*.",
                    },
                ],
            }],
            "no-restricted-syntax": ["error",
                {
                    selector: "ExpressionStatement[directive='use server']",
                    message: "Server Actions belong in the Express API, not the frontend.",
                },
                {
                    selector: "JSXAttribute[name.name='role']" +
                        "[value.value=/^(listbox|menu|dialog|tablist|separator|switch|" +
                        "slider|radiogroup|toolbar|tree)$/]",
                    message: "Use the matching @ui-sdk/react/<component> instead of " +
                        "hand-rolling this ARIA role.",
                },
            ],
        },
    },
    {
        files: ["packages/contracts/src/**/*.ts"],
        rules: {
            "no-restricted-imports": ["error", {
                patterns: [
                    "@supabase/*", "@cents/api", "@cents/api/*",
                    "next", "next/*", "react", "node:*", "**/apps/**",
                ],
            }],
        },
    },
    {
        files: ["apps/web/src/**/*.{ts,tsx}"],
        plugins: { cents: centsPlugin },
        rules: {
            "@next/next/no-html-link-for-pages": "off",
            "cents/no-ui-sdk-as-prop": "error",
            "cents/no-index-key": "error",
        },
    },
    globalIgnores([
        "**/.next/**", "**/dist/**", "playwright-report/**", "test-results/**", "**/next-env.d.ts",
    ]),
]);
