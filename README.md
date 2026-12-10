<img src="assets/icon.svg" width="64" height="64" alt="">

# Toolbelt

A Spotlight-style bar of quick dev tools. Press **Ctrl+Space** on Windows (**Option+Space** on macOS), paste a JWT, and it opens.
Change the shortcut in Settings: tray → **Settings…**, or **Ctrl+,** (**Cmd+,** on macOS) in the app.

<img src="assets/screenshots/bar.png" width="760" alt="The Toolbelt bar listing recent tokens">

Type or paste a token and the bar spots it:

<img src="assets/screenshots/jwt-match.png" width="760" alt="The bar matching a pasted JWT">

A pasted token opens the decoder by itself. Otherwise press Enter:

<img src="assets/screenshots/jwt-tool.png" width="760" alt="The JWT Decode tool showing header, payload and claims">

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
