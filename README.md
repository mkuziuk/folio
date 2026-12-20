# Folio

A desktop reader for math textbooks and papers with Codex chat, LaTeX notes and editable plots.

[Install Folio](#install) · [Reading guide](docs/guide.md) · [Supported files](docs/guide.md#books-documents-and-scans) · [What Codex can see](docs/guide.md#what-gets-shared)

## Ask Codex about a figure

**How does a 60° release change a pendulum’s period?** Use **Select area** on the left plot in [*Notes on Diffy Qs*, Figure 8.8](https://www.jirka.org/diffyqs/diffyqs.pdf#page=367). Click **p. 366** in the reply to check the **7.32%** increase.

<a href="docs/select-area.gif" title="Open the graph demo">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/select-area.png">
    <img src="docs/select-area.gif" width="900" alt="Codex compares two curves in the selected plot. Its 7.32% answer links to the period integral on page 366.">
  </picture>
</a>

## Sketch a canvas note

The small-angle model assumes sin x ≈ x. Circle the gap in [*Active Calculus*, Figure 8.2.2](https://activecalculus.org/wp-content/uploads/2025/08/acs2e-8-7-25.pdf#page=522) and plot `x - sin(x)` beside it on the [canvas](docs/guide.md#canvas-notes).

<a href="docs/canvas-notes.gif" title="Open the canvas demo">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/canvas-notes.png">
    <img src="docs/canvas-notes.gif" width="900" alt="The annotated sine graph sits beside a plot of the error. A handwritten π/3 and an arrow mark the gap of 0.181.">
  </picture>
</a>

## Pin a LaTeX note to a passage

At 60°, Bernoulli’s formula in [*Kissing the cheeks of Huygens*](https://pure.uva.nl/ws/files/177958750/Kissing_the_cheeks_of_Huygens.pdf#page=10) predicts a **6.85%** increase. Attach the calculation to the sentence that introduces the formula.

<a href="docs/math-notes.gif" title="Open the LaTeX demo">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/math-notes.png">
    <img src="docs/math-notes.gif" width="900" alt="Folio previews a LaTeX equation as it is typed, then shows the saved calculation above the highlighted passage in the paper.">
  </picture>
</a>

## Compare sources

Drop the paper into the textbook chat or use **+ → Connect folder…** to give Codex read-only access to your lecture notes.

<details>
<summary>Why does Bernoulli’s formula give 6.85% instead of 7.32%?</summary>

![Folio shows the paper and the textbook citation in one chat. Codex saves the next term beside the integral. It brings the estimate to 7.28%.](docs/compare-sources.png)

</details>

With **Full access**, Codex can attach notes to a passage, edit a canvas or revise a book in place. **Undo edit** restores the previous library copy.

**[Full access](docs/guide.md#what-gets-shared) is off by default.** It lets Codex run commands, use the network and read, change or delete files on your computer.

*Demos adapted from [two textbooks and a paper](docs/credits.md#readme-demos). The Codex replies are scripted.*

## Install

Read and annotate PDFs, EPUBs and Markdown offline. For chat, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` once to sign in.

### macOS 13.5+ · Apple silicon

Build locally to avoid the unnotarized DMG. If needed, run `xcode-select --install` first. Paste both lines into Terminal.

```sh
git clone --depth 1 --branch v1.9.1 https://github.com/mkuziuk/folio.git Folio-1.9.1 &&
./Folio-1.9.1/scripts/install-mac.sh
```

Open **Folio** in Applications. [Mac installation help](docs/install.md#build-on-your-mac)

### Windows

Run Setup for [Intel or AMD](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64-Setup.exe) or [Arm64](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64-Setup.exe). Both installers are [unsigned](docs/install.md#windows).

### Linux

On Debian or Ubuntu, download the DEB and run the matching command in your download folder.

| Download | Install |
| --- | --- |
| [Intel or AMD](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.deb) | `sudo apt install ./Folio-Linux-x64.deb` |
| [Arm64](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.deb) | `sudo apt install ./Folio-Linux-arm64.deb` |

Start Folio from the app menu or run `folio-reader`. [Other Linux desktops](docs/install.md#other-linux-desktops)

### Update Folio

Folio checks daily for app and Codex CLI updates. Click the update arrow or open [**Settings → Software Update**](docs/install.md#update-folio) to install them.

<details>
<summary>Portable downloads, disk image and checksums</summary>

| System | Intel or AMD | Arm64 |
| --- | --- | --- |
| [Linux archive](docs/install.md#other-linux-desktops) | [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.tar.gz) | [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.tar.gz) |
| [Windows portable](docs/install.md#windows) | [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64.zip) | [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64.zip) |

**macOS 13+** · [Apple silicon DMG](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-arm64.dmg) ([unnotarized](docs/install.md#using-a-dmg))

[All releases](https://github.com/mkuziuk/folio/releases) · [Verify a download](docs/install.md#verify-a-download) · [SHA-256 checksums](https://github.com/mkuziuk/folio/releases/latest/download/SHA256SUMS)

</details>

<details>
<summary>Build, test and release Folio</summary>

Build on the target OS and CPU with Node.js 26 and npm. Use `nvm install` for the pinned version. Packages go to `release/files`.

```sh
npm ci
npm test
npm run dist
npm run test:package
```

- **macOS** requires Apple silicon, Arm64 Node.js and Xcode Command Line Tools.
- **Windows** uses Inno Setup 6 for the installer.
- **Linux** uses `dpkg-deb` and GNU tar. On headless systems, run `xvfb-run -a npm run test:package`.

Package tests run offscreen with a temporary library and a simulated Codex CLI. On macOS or Linux, `node tests/fixtures/cli-access.mjs "$(command -v codex)"` checks the installed CLI’s permissions with a temporary home and a local test endpoint.

- `npm run test:e2e` requires macOS tools. `npm run dev` opens a visible window.
- `FOLIO_USER_DATA` sets the library folder. `FOLIO_CODEX` sets the absolute CLI path.

Run the [Release workflow](https://github.com/mkuziuk/folio/actions/workflows/release.yml) manually to test all five targets without publishing. For Microsoft Store submissions, see [Windows packaging](docs/distribution.md#windows).

To publish, update the npm version, the install command above, the [Mac guide](docs/install.md#build-on-your-mac) and [release notes](docs/release.md), then push the matching `vX.Y.Z` tag.

</details>

[Keyboard shortcuts](docs/guide.md#keyboard-shortcuts) · [Back up your library](docs/guide.md#keep-your-library) · [Credits and sources](docs/credits.md) · [Shelf artwork](docs/cover-art.md)
