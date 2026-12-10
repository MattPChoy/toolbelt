# AGENTS.md

Guidance for coding agents working in this repo.

## What this is

Toolbelt is a Spotlight-style desktop bar of quick dev tools. A global hotkey
(Ctrl+Space on Windows, Option+Space on macOS; changeable in Settings, opened
from the tray's "Settings…" or Ctrl+, / Cmd+,) shows the bar; the user types or
pastes, the bar detects the right tool, and Enter opens it (a paste with one
clear match opens by itself). Every tool is a plugin. The first plugin is JWT
Decode.

Stack: Tauri 2 (Rust shell) + Vue 3 + Vite + TypeScript 5.9, managed with bun.

## Layout

- `src/api/` — the plugin contract (`@toolbelt/api`). Plugins import only this.
- `src/host/` — the host: smart bar, tool frame, plugin registry, host API
  (storage, clipboard, UI), window sizing.
- `src/styles/tokens.css` — every design token. `base.css` — shared classes.
- `plugins/<id>/` — one folder per plugin, with a `toolbelt.json` manifest.
  - `plugins/jwt-decode/core/` — pure TS: extract, decode, claims, verify,
    identity. No Vue, no host.
- `src-tauri/` — Rust shell: global shortcut, tray, single instance,
  autostart, window effects. `tauri.windows.conf.json` overrides for Windows.
- `scripts/install.ps1` — one-line Windows installer, published per release.
- `wireframes/` — the design board (source of truth for UI). `wireframes/shots/`
  is gitignored.

## Commands

```sh
bun install
bun run dev          # Vite only, in a browser (http://localhost:1420)
bun run tauri dev    # the real app (needs Rust + platform deps)
bun run check        # format:check, lint, lint:css, dup, typecheck, test
bun run build        # typecheck + production frontend build
```

`bun run check` must pass before every commit. CI runs it too.

Dev-only URL flags for the browser build: `?q=<text>` pre-fills the bar,
`?open` runs the top match, `?seed` seeds sample history, `?noblur` uses solid
surfaces, `?wallpaper` adds a bright backdrop, `?platform=windows` fakes the
Windows styling, `?settings` opens the settings page.

Rust can be compile-checked without a local toolchain:

```sh
docker run --rm --user $(id -u):$(id -g) -e CARGO_HOME=/cargo -e HOME=/tmp \
  -v toolbelt-cargo:/cargo -v "$PWD":/work -w /work/src-tauri \
  toolbelt-rust-build cargo clippy
```

## Rules

### Plugin boundary

- Files under `plugins/**` may import only `@toolbelt/api`, `vue`, and files
  inside their own plugin folder. Never `src/host/**` or `@tauri-apps/*`.
  ESLint enforces this.
- Plugins persist through `host.storage` and use `host.clipboard`. Host calls
  are async and serializable so plugins can later move into a sandbox.
- Duplication across the plugin/host boundary is allowed; don't import across
  it to dedupe.

### Design

- Raw colours, spacing, radii and font sizes live only in
  `src/styles/tokens.css`. Everything else uses `var(--…)`. Stylelint enforces
  this.
- 8px grid: spacing is 8, 16, 24, 32, 40, 48, with 4 as the only half-step.
  Component heights and radii are multiples of 4/8.
- Visual style: Linear-like and calm, with liquid-glass surfaces. Respect
  `prefers-reduced-motion` and `prefers-reduced-transparency`.
- Match `wireframes/index.html` for UI.

### Security

- Never store or log tokens' verify secrets or keys. "Signature verified" only
  comes from `verifySignature` returning ok. `alg: none` never verifies.
- History stores only the cleaned token plus user title/notes.

## Commits

- Use [Conventional Commits](https://www.conventionalcommits.org/):
  `type(scope): summary`, imperative mood, lower case, no trailing period.
  - Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`,
    `build`, `ci`, `chore`.
  - Scopes: `api`, `host`, `shell`, `jwt-decode`, `install`, `design`, or none.
  - Body explains why, wrapped at 72 columns.
- No AI attribution: no `Co-Authored-By` trailers, no "Generated with" lines,
  no tool credits in commits, PRs, code or docs.
- One logical change per commit.
- Pushing to `main` builds and publishes a release (`v0.1.<run number>`).
