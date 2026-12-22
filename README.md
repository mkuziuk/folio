<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="docs/rest-dark-still.png">
    <source media="(prefers-reduced-motion: reduce)" srcset="resources/icon/Rillo.png">
    <source media="(prefers-color-scheme: dark)" srcset="docs/rest-dark.png">
    <img src="docs/rest.png" alt="A curled-up armadillo" width="92" height="92">
  </picture>
  <br>
  Rillo
</h1>

<p align="center">
  A desktop reader for books, textbooks and research papers.<br>
  Pin LaTeX notes to a page, sketch a graph and ask Codex about a figure.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="docs/guide.md">Reading guide</a> ·
  <a href="docs/guide.md#books-documents-and-scans">Supported files</a> ·
  <a href="docs/guide.md#keyboard-shortcuts">Shortcuts</a>
</p>

## Ask Codex about a figure

<a href="docs/select-area.webp">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/select-area.png">
    <img src="docs/select-area.webp" width="900" alt="Codex compares two curves in the selected plot and links to the period integral on page 366.">
  </picture>
</a>

## Sketch a canvas note

<a href="docs/canvas-notes.webp">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/canvas-notes.png">
    <img src="docs/canvas-notes.webp" width="900" alt="A handwritten π/3 and an arrow mark the gap between the sine curve and its tangent beside a plot of the error.">
  </picture>
</a>

## Pin a LaTeX note to a passage

<a href="docs/math-notes.webp">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/math-notes.png">
    <img src="docs/math-notes.webp" width="900" alt="A LaTeX equation renders as it is typed. The saved note appears above the highlighted passage in the paper.">
  </picture>
</a>

## Install

[macOS · Apple silicon](docs/install.md#build-on-your-mac) · [Windows](docs/install.md#windows) · [Linux](docs/install.md#linux) · [Rillo 1.10.2](https://github.com/mkuziuk/rillo/releases/tag/v1.10.2) · [Build from source](docs/distribution.md#build-from-source)

**Coming from Folio?** [Install Rillo once](docs/install.md#update-rillo) to switch to the new repository. Rillo opens your existing library in place. The downloads keep their Folio filenames.

To try this checkout with Node.js 26, run `npm ci` and then `npm start`.

Reading, highlighting and notes work offline. For chat, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` once to sign in.

**[Full access](docs/guide.md#what-gets-shared) starts off for each book.** Enabling it lets Codex edit notes and books, run commands, use the network and read, change or delete files on your computer.

[Sync across computers](docs/guide.md#sync-across-computers) · [Updates](docs/install.md#update-rillo) · [Back up your library](docs/guide.md#keep-your-library) · [Demo sources and credits](docs/credits.md#readme-demos) · [Cover artwork](docs/cover-art.md)
