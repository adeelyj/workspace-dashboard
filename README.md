# Workspace Dashboard (Electron + WebContentsView)

A Windows-focused Electron workspace dashboard with WebContentsView tiles and persistent workspaces.

Core constraints implemented:
- `WebContentsView` only for embedded apps (no `BrowserView`, no `<webview>`, no iframes).
- Hardened defaults: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`.
- Allowlist-based navigation policy with external fallback for unknown URLs.
- Single persistent app session (`persist:dashboard`).

## Tech Stack

- Electron 40
- React + TypeScript
- react-grid-layout (drag/resize tiles)
- electron-store (workspace/settings persistence)
- tsup + Vite

## Run

### Prerequisites

- Node.js 20+
- npm 10+

### Commands

```powershell
npm install
npm run dev
```

Quality and safety gates:

```powershell
npm run verify
npm run test:smoke
npm run icons:report
```

Production-style run:

```powershell
npm run build
npm run start
```

Notes:
- This repo includes a launcher script that strips `ELECTRON_RUN_AS_NODE` for Electron processes.
- If port `5173` is already in use, stop that process or change Vite port in `vite.config.ts`.
- Use `npm run verify` as the required pre-merge gate.
- Run `npm run icons:sync` to auto-fill missing local icons and commit generated assets under `public/icons`.

## Apps

From UI:
- Left rail shows an **Apps** list.
- Left-side utility pane provides one-click workspace switching + app/workspace controls.
- Click an app icon to open a tile in the active workspace.
- The current built-in app catalog is:
- Gmail
- Calendar
- Tasks
- Notes

## Workspaces

- Workspaces are persisted and auto-saved.
- Switching workspace restores tile list + grid layout.
- Last active workspace is restored on launch.
- Quick switch defaults to `Ctrl/Cmd+1` through `Ctrl/Cmd+9` for the first nine workspaces (including when a tile is focused).
- Utility panel collapse toggle defaults to `Ctrl/Cmd+^` (`Ctrl/Cmd+Shift+6`).
- Shortcuts can be edited live from the `K` (Shortcuts) drawer; no rebuild needed.
- Workspace drawer supports template-first placement (`focus`, `duo`, `tri`, `quad`) and one-by-one app opening.

Workspace model:
- `id`
- `name`
- `layoutTemplateId`
- `layout` (react-grid-layout items)
- `tiles` (`tileId`, `appId`, `urlOverride`)

Settings model includes:
- `windowBehavior` (`mode`, `resizeRule`, `liveSyncFps`, `boundsDiffPx`)
- `theme` (`dark` | `light-vivaldi`)
- `shortcuts` (live-editable keyboard bindings)

## Themes and Display Modes

- Global theme switcher supports:
- `dark`
- `light-vivaldi`
- Theme can be toggled quickly from the left rail and configured from the `K` drawer.
- Each tile supports persisted display mode:
- `desktop`
- `mobile`
- Mobile mode applies device emulation + mobile user agent and can be toggled from tile header or Tiles drawer.

## Security Notes

### Renderer shell
- `contextIsolation: true`
- `sandbox: true`
- `nodeIntegration: false`
- `webviewTag: false`
- `webSecurity: true`

### Embedded tile content (`WebContentsView`)
- Bound to one persistent app session.
- Navigation restricted by allowlist hosts.
- Non-allowlisted navigations are blocked and opened externally.
- Popup behavior is per app (`same-tile` / `external` / `deny`) with allowlist enforcement.
- Per-app compatibility profile: allowlisted hosts, popup mode (`same-tile` / `external` / `deny`), and explicit permission allowlist.
- Permission checks/requests default deny in sessions unless explicitly granted by the app profile.
- Paste fallback is handled in-tile for `Ctrl/Cmd+V` and `Shift+Insert` when sites block default paste.

### Runtime app icons
- App icon picker supports `.svg`, `.png`, `.jpg`, `.jpeg`.
- Selected icons are copied into `userData/icons` and served via `dashboard-icon://...`.
- Rebuild is not required to update icons selected through the picker.
- Local filesystem icon paths entered while adding/saving an app are auto-imported at save time.

### IPC
- Preload exposes a narrow, typed API (`window.dashboard`).
- Renderer cannot access Node APIs directly.

### Public repository hygiene
- The public repo excludes local handover notes, build outputs, `node_modules`, and editor files.
- No API keys, OAuth client secrets, access tokens, or local Electron user data are required by the app.
- `npm audit` should report zero vulnerabilities before publishing a release.

## Extensions (Experimental)

Left rail `Ext` drawer includes unpacked extension controls:
- `Load unpacked...` loads extension into the app session.
- `Clear Session Cache` clears Chromium HTTP cache for the app session.
- Paths are persisted and reloaded on startup.
- Failed extension loads are non-fatal and reported via status.

Caveats:
- Extension support is best-effort and not required for core dashboard behavior.
- Some Chrome extensions may not function inside Electron sessions.
- Only load unpacked extensions you trust. Loaded extensions run inside the persistent dashboard session and are intentionally allowed file access.

## Log Triage

Common lines and meaning:
- `ERR_BLOCKED_BY_CSP` for tracker/ad URLs: usually benign site-level CSP behavior.
- `ssl_client_socket_impl ... net_error -100/-101`: usually network/ad endpoint failures; typically non-fatal.
- `Invalid cache (current) size`: cache corruption indicator; use `Clear Session Cache`.

Actionable local fix included:
- Startup launcher no longer uses `spawn(..., { shell: true })`, removing `[DEP0190]` warning.

## Manual Sanity Checklist

1. Start app with `npm run dev`.
2. Confirm left rail, center scrollable canvas, and drawer panels render.
3. In Workspaces drawer, choose a template and click `Apply Template`.
4. Add app tiles from left rail one-by-one and verify slots fill in template order.
5. Drag and resize tiles; verify embedded content follows during movement/resizing.
6. Resize the main window and confirm proportional tile resizing remains usable.
7. Scroll vertically and verify offscreen tiles hide/show.
8. Create another workspace and switch between workspaces.
9. Restart app and confirm workspace/layout/template persistence.
10. Use extension controls to load/remove unpacked extension path (experimental).

## Bounds Stability Regression

Run this focused pass after any changes in bounds sync, scrolling, or tile sizing:

Quick target:

```powershell
npm run check:bounds
```

1. Start with telemetry enabled: `npm run dev:debug-bounds`.
2. Open at least 2 tiles in one workspace.
3. Long scroll up/down with 2+ tiles.
Expected: no persistent overlap, offscreen tiles hide correctly, returning tiles reappear in correct slots.
4. Resize main window while scrolled.
Expected: no stuck oversized views; visible content remains aligned after settle.
5. Open and close drawer while scrolled.
Expected: no stale overlays over sidebar/drawer; tiles realign after layout shift.
6. Drag/resize a tile after scrolling.
Expected: tile remains aligned after interaction stop; no new overlaps.
7. Switch workspace while scrolled.
Expected: old workspace views hide/reset; new workspace views appear only in matching cards.

Regression result template:

- Long scroll up/down: `PASS` / `FAIL` (note tile IDs if failing)
- Resize while scrolled: `PASS` / `FAIL`
- Drawer toggle while scrolled: `PASS` / `FAIL`
- Drag/resize after scroll: `PASS` / `FAIL`
- Workspace switch while scrolled: `PASS` / `FAIL`

## Debug Bounds Telemetry

Telemetry is disabled by default and enabled only when `DASHBOARD_DEBUG_BOUNDS` is truthy (`1`, `true`, `yes`).

Commands:

```powershell
npm run dev:debug-bounds
```

Normal run (no telemetry):

```powershell
npm run dev
```

Log stream includes two stages:

1. `stage=renderer-send`
- Batch summary for each outbound `sendBoundsBatch`.
- Per-tile line only when payload for that tile changed.

2. `stage=main-apply`
- Batch summary for each `applyBoundsBatch`.
- Per-tile line only when effective applied state changed.
- Includes:
  - `action`: `visible` | `hidden-offscreen` | `hidden-zero` | `hidden-explicit`
  - `clamped`: `1` when applied bounds were clamped

Example lines:

```text
[bounds] stage=renderer-send batchSeq=42 items=3 changed=2
[bounds] stage=renderer-send batchSeq=42 tileId=tile-gmail x=97 y=54 width=745 height=502 visible=1 changed=1
[bounds] stage=main-apply batchSeq=42 items=3 hiddenInput=1 visibleInput=2 changed=2
[bounds] stage=main-apply batchSeq=42 tileId=tile-gmail input=(x:97,y:54,w:745,h:502,visible:1) applied=(x:97,y:54,w:745,h:502,visible:1) action=visible clamped=0 changed=1
```

Interpretation guidance:

- If renderer shows expected movement but main apply does not, inspect main `action`/`clamped`.
- Repeated contradictory state flips for the same `tileId` without user input indicate an unstable sync path worth investigating.

## Release Checklist

1. Run `npm run verify` and confirm all checks pass.
2. Run `npm run check:bounds` and execute the manual bounds pass in telemetry mode.
3. Record bounds regression results (`PASS`/`FAIL`) in release notes.
