<img src="assets/icon.svg" width="64" height="64" alt="">

# Toolbelt

A Spotlight-style bar of quick dev tools. Press **Alt+Space**, paste a JWT, hit Enter.

## Install (Windows)

Paste into PowerShell:

```powershell
irm https://github.com/MattPChoy/toolbelt/releases/latest/download/install.ps1 | iex
```

Installs for your user only (no admin) and starts the app. Run it again to update.

## Develop

```sh
bun install
bun run tauri dev   # run the app
bun run check       # format, lint, duplication, types, tests
```
