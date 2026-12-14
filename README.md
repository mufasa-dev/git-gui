# 🖥️ Dev Brook

A **cross-platform desktop app** for managing **Git repositories**, built with **[Tauri](https://tauri.app/)** and **[SolidJS](https://www.solidjs.com/)**, styled using **TailwindCSS**.

It provides a **modern and intuitive interface** to work with **branches, commits, staging, and remote operations** (fetch, pull, push), all without touching the terminal! ⚡

[![My Skills](https://skillicons.dev/icons?i=tauri,rust,solidjs,ts,tailwind,vscode)](https://skillicons.dev)

---

## ✨ Features

* 📂 **Open multiple repositories** and switch between them
* 🌿 **View local and remote branches**
* ⬆️⬇️ **Branch status** (ahead/behind relative to remote)
* 📝 **Commit history** for the current branch with details
* ⚡ **Stage / Unstage files** individually or in bulk
* 🗑️ **Discard changes** easily
* ✅ **Create commits** with message, description, and *amend* option
* 🌍 **Remote operations**: fetch, pull, push and merge
* 📦 **Stash management**: create named stashes, inspect diffs, apply, pop, drop and use them across branches
* 🏷️ **Tag management**: create lightweight or annotated tags, navigate commits, checkout and sync with remotes
* 🎨 **Beautiful responsive UI** with custom animations and icons ✨

---

## 🛠️ Technologies

* [Tauri](https://tauri.app/) → Native backend + Git integration 🦀
* [SolidJS](https://www.solidjs.com/) → Reactive frontend ⚛️
* [TailwindCSS](https://tailwindcss.com/) → Fast, modern styling ✨
* [Font Awesome](https://fontawesome.com/) → Icons for fetch, pull, push, etc. 🎨

---

## 📦 Installation

### Prerequisites

* [Rust](https://www.rust-lang.org/) 🦀
* [Node.js](https://nodejs.org/) 🔥
* Git installed and available in your system `PATH`

### Steps

```bash
# Clone this repository
git clone https://github.com/mufasa-dev/git-gui.git
cd git-gui

# Install frontend dependencies
npm install

# Run in development mode
npm run tauri dev

# Build the executable
npm run tauri build
```

---

## 🔄 Releases & auto-update

Installed apps check the latest GitHub release and offer the update in-app (download, install and restart). Releases are built and signed by `.github/workflows/release.yml`.

### One-time setup

1. Generate the signing key **on your machine** (keep the private key secret and backed up: without it you can't ship updates to existing installs):

   ```bash
   npm run tauri signer generate -- -w ~/.tauri/devbrook.key
   ```

2. Paste the **public** key (`~/.tauri/devbrook.key.pub`) into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` and commit it.
3. In the GitHub repo, go to **Settings → Secrets and variables → Actions** and add:
   * `TAURI_SIGNING_PRIVATE_KEY`: the contents of `~/.tauri/devbrook.key`
   * `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the password you chose (if any)
   * `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `GO_API_URL`, `POLAR_CHECKOUT_ID`, `DEVBROOK_GITHUB_CLIENT_ID` (the same values from your `.env`)

### Shipping a new version

```bash
# 1. Bump "version" in package.json (tauri.conf.json reads it from there), e.g. 0.2.0
git commit -am "chore: release v0.2.0"
# 2. Tag with the same number and push
git tag v0.2.0
git push && git push origin v0.2.0
```

The workflow builds Windows and Linux, uploads the installers plus `latest.json` to a **draft** release. Review it and click **Publish release**: from then on, installed apps show the update prompt.

> On Linux, in-app updates work for the **AppImage** build. Users of the `.deb`/`.rpm` get the prompt with a link to download the new package.

To build a signed release locally: set `TAURI_SIGNING_PRIVATE_KEY` (and the password) and run `npm run tauri build -- --config src-tauri/tauri.release.conf.json`.

---

## 🚀 How to use

1. Launch the application 🚀
2. Click **"Open Repository"** and select a folder containing `.git` 📂
3. Browse **branches** and check commit history and remote status 🌿
4. Use the **Local Changes** tab to stage/unstage files ⚡
5. Write your **commit message** and confirm ✅
6. Use **fetch, pull, and push** buttons to sync with remote 🌍

---

## 📌 Roadmap

* [X] Show commit history with diffs 🔍
* [ ] Support GitHub and Azure Devops Pull Requests 🌎
* [ ] Support GitHub and Azure Devops Pipelines 🚀
* [ ] Visual merge & rebase 🧩
* [X] Git user settings ⚙️
* [X] Git stash and tags 📝

