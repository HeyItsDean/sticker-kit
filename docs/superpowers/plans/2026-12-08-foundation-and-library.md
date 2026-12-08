# Foundation and Library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One codebase that runs a personal sticker/GIF library as a web app, browser extension, desktop app and Android app.

**Architecture:** All data logic lives in `packages/core` (no DOM, works in a service worker). All screens live in `packages/app`, which talks to the device only through a `Platform` interface. Each folder under `apps/` is a thin shell that supplies a `Platform` and mounts the shared app.

**Tech Stack:** pnpm workspaces, TypeScript 5.9, React 19, Vite 8, Dexie 4, fflate, Vitest + fake-indexeddb, vite-plugin-pwa, WXT, Tauri 2, Capacitor 9 (Node 24).

**Spec:** the project master plan (Phase 1 "Library", plus the shells from Phases 4 and 5). Editor, sync and WhatsApp packs are later plans.

## Global Constraints

- Product name is "Sticker Kit"; app id `io.github.heyitsdean.stickerkit`.
- Licence MIT. No GPL/AGPL/non-commercial dependencies. No Google Play Services or Firebase.
- No network calls: the library never leaves the device in this plan.
- Accepted media: PNG (incl. APNG), JPEG, GIF, WebP, identified by file bytes, never by extension.
- Import limits: 25 MB per file; a plain ZIP at most 5,000 entries and 500 MB unpacked (our own backups: 2 GB).
- Layout works from 320 px wide; touch targets at least 24 px; every drag action has a button equivalent; honour reduced motion.
- One typeface (Bricolage Grotesque, bundled). Accent is cut-line magenta, used only for selection and primary actions.

## Review Focus

- A file that lies about its type, or is truncated: skipped with a reason; the rest of the batch still imports.
- The same sticker imported again, including after deleting it: no duplicate; the deleted one comes back.
- Restoring a backup twice, or into a library that already has content: no duplicates; tags are combined.
- Undoing a merge when the target already held some of the source's stickers: those stay in the target.
- A hostile or enormous ZIP: oversized entries are skipped, nothing crashes.

---

### Task 1: Media inspection (`packages/core`)

**Files:** `packages/core/src/media.ts`, `packages/core/src/hash.ts`; test `packages/core/test/media.test.ts`

**Interfaces — produces:**
`type Mime = 'image/png'|'image/jpeg'|'image/gif'|'image/webp'`;
`interface MediaInfo { mime: Mime; ext: 'png'|'jpg'|'gif'|'webp'; width: number; height: number; animated: boolean }`;
`inspectMedia(bytes: Uint8Array): MediaInfo | null`; `sha256Hex(bytes: Uint8Array): Promise<string>`.

- [x] Failing tests: still and animated PNG, GIF and WebP report size and `animated`; JPEG reports size; text bytes and truncated headers return `null`.
- [x] Run `pnpm test` (fails: module missing), implement header parsers, run again (passes), commit.

### Task 2: Library operations (`packages/core`)

**Files:** `packages/core/src/{types,db,library,search}.ts`; test `packages/core/test/library.test.ts`

**Interfaces — produces:** `class Library` with `add(files: IncomingFile[], opts?)`, `list(query)`, `file(id)`, `thumb(hash)`, `rename`, `setTags`, `setFavorite`, `markUsed`, `remove(ids): Promise<Undo>`, `createCollection`, `renameCollection`, `removeCollection(): Promise<Undo>`, `addToCollection`, `removeFromCollection(): Promise<Undo>`, `mergeCollections(targetId, sourceIds): Promise<Undo>`, `collections()`, `collectionsOf(stickerId)`.
`IncomingFile = { name: string; bytes: Uint8Array; folder?: string }`; `ImportReport = { added: string[]; existing: string[]; skipped: { name: string; reason: string }[] }`; `Undo = () => Promise<void>`.

- [x] Failing tests: import and dedupe; revive after delete; mixed good/bad batch; folder name becomes a collection; search matches name, tag and collection name with every word required; favourites and recent views; blank collection name rejected; merge then undo keeps the target's own members.
- [x] Run (fails), implement with Dexie using soft deletes and `updatedAt` (ready for sync), run (passes), commit.

### Task 3: Backup and archives (`packages/core`)

**Files:** `packages/core/src/backup.ts`; test `packages/core/test/backup.test.ts`

**Interfaces — produces:** `exportBackup(lib): Promise<Uint8Array>`; `importArchive(lib, zip: Uint8Array, opts?): Promise<ImportReport>`.
Backup is a ZIP with `stickerkit.json` (`version: 1`) and `files/<sha256>.<ext>`.

- [x] Failing tests: round trip into an empty library; restore twice adds nothing; tags combine; a plain ZIP of images imports with folders as collections; entry over 25 MB is skipped; corrupt ZIP throws a readable error.
- [x] Run (fails), implement, run (passes), commit.

### Task 4: Shared app and web shell

**Files:** `packages/app/src/**`, `apps/web/**`; tests `packages/app/test/*.test.ts`; browser check `e2e/smoke.py`

**Interfaces — produces:**
`type SendAction = 'copy'|'copyFile'|'share'|'save'`;
`interface Platform { id; actions(f: FileMeta): SendAction[]; run(action, f: StickerFile): Promise<string>; saveFile(name, bytes, mime): Promise<string>; drag?(f, event): void }`;
`webPlatform: Platform`; `mountStickerKit(el: HTMLElement, platform: Platform): void`.

- [x] Failing tests: stills offer copy first; animated files never offer image copy; file names are safe on Windows.
- [x] Build UI: sidebar/chips, search, grid, details panel/sheet, multi-select, collections, merge, undo toast, backup/restore, empty state.
- [x] `e2e/smoke.py` imports files in Chrome, searches, tags, merges, undoes, copies, backs up; screenshots at 1280, 390 and 320 px.

### Task 5: Browser extension

**Files:** `apps/extension/**`

- [x] WXT side panel (Chrome) / sidebar (Firefox) mounting the shared app; context menu "Save to Sticker Kit" on images.
- [x] Build for Chrome and Firefox; load the Chrome build in a browser and check the panel page and the save path.

### Task 6: Desktop app

**Files:** `apps/desktop/**`

- [x] Tauri shell; platform adds copy-as-file (keeps GIF motion), native save, drag-out, global shortcut Ctrl/Cmd+Alt+K (Shift+S would steal "Save As"), copy image through the native clipboard.
- [x] `cargo build` succeeds on Linux here; Windows installer built in CI.

### Task 7: Android app

**Files:** `apps/android/**`

- [x] Capacitor shell; platform shares through the Android share sheet and saves backups the same way; back button closes the open panel.
- [x] `cap add android` and `cap sync` succeed; APK built in CI.

### Task 8: CI, docs, review

**Files:** `.github/workflows/{ci,release}.yml`, `README.md`, `LICENSE`

- [x] CI runs tests, type checks and web/extension builds; release workflow attaches web, extension, Windows and Android builds to each run; a public release only when started by hand with "publish".
- [x] Full test run, code review, fix findings.
