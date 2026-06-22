# CLAUDE.md

## Project Overview

This is an **Obsidian plugin development project**. The plugin is built with TypeScript and bundled with esbuild into a single `main.js` that Obsidian loads alongside `manifest.json`.

## Tech Stack

- **Language:** TypeScript (strict mode, target ES6, module ESNext)
- **Bundler:** esbuild (CJS output, target es2018)
- **Runtime:** Obsidian plugin API (`obsidian` package, marked external)

## Project Structure

- `src/main.ts` — Plugin entry point. Default-exports a class extending `obsidian.Plugin`. `onload`/`onunload` are the plugin lifecycle hooks.
- `esbuild.config.mjs` — Build config. `npm run dev` watches; `npm run build` (or `node esbuild.config.mjs production`) produces a minified production bundle.
- `manifest.json` — Obsidian plugin manifest (id, version, minAppVersion, etc.). The `id` is currently a placeholder (`obsidian-plugin`) — rename consistently across `package.json`, `manifest.json`, and `versions.json` when finalizing.
- `versions.json` — Maps each plugin version to its minimum required Obsidian app version.
- `tsconfig.json` — TypeScript compiler config.
- `main.js` — Bundled output (gitignored).

## Build Commands

- `npm run dev` — esbuild watch mode (rebuilds on source change, emits inline sourcemaps).
- `npm run build` — production bundle (no sourcemap, tree-shaken).

## Development Notes

- `obsidian`, `electron`, the `@codemirror/*` and `@lezer/*` packages, and Node built-ins are all marked `external` in esbuild — they are provided by the Obsidian runtime at load time, never bundled.
- The plugin `id` in `manifest.json` is a placeholder; update it together with `package.json` `name` and the entry in `versions.json` before release.
