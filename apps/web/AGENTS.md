<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Frontend Design Conventions

## Aesthetic
- Minimal brutalist: warm cream paper (`#fbf7f5`), ink black (`#0a0a0a`), muted body copy (`#4b484a`), `1.5px solid #0a0a0a` borders, and `0px` border radius.
- Use pastel pink (`#ffd1e6`) and rose pink (`#ec4899`) sparingly as highlighter accents (offset bar behind hero `cents`, hard offset shadows, focus rings, active tags).
- Keep layouts generous, structured with hairline grids, and free of soft drop shadows or gradients.

## Typography
- **Logo & hero wordmark** (lowercase `cents`): `Archivo Black` (`--font-archivo-black`, `font-weight: 400`, tight negative tracking).
- **Headers, navigation, buttons, tags & inputs**: `IBM Plex Mono` (`--font-ibm-plex-mono`).
- **App interface & body copy**: `Neue Haas Grotesk` (`"Neue Haas Grotesk Display Pro", "Neue Haas Grotesk Text Pro", "Neue Haas Grotesk", "Helvetica Neue", Helvetica, Arial, sans-serif`).
- **ASCII art / canvas**: `JetBrains Mono` (`--font-jetbrains-mono`, resolved via `getComputedStyle` after `document.fonts.ready`).

## Components & Copy
- Use shadcn components from `@/components/ui/*` (add via `cd apps/web && npx shadcn@latest add <component>`) rather than hand-rolling dialogs, menus, tabs, or popovers.
- Respect `prefers-reduced-motion: reduce` for canvas and animation effects.
