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
  Explore interactive HTML in Codex replies, write on a tablet and pin LaTeX notes to a page.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="docs/guide.md">Reading guide</a> ·
  <a href="docs/guide.md#books-documents-and-scans">Supported files</a> ·
  <a href="docs/guide.md#keyboard-shortcuts">Shortcuts</a>
</p>

## Turn a textbook figure into an interactive graph

<a href="docs/figure-to-graph.webp">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/figure-to-graph.png">
    <img src="docs/figure-to-graph.webp" width="900" alt="Select Figure 8.8 and ask Codex about the pendulum. Dragging the slider in the HTML reply changes the angle, the graph and the period.">
  </picture>
</a>

## Connect a tablet and write beside your book

<a href="docs/tablet-writing.webp">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/tablet-writing.png">
    <img src="docs/tablet-writing.webp" width="900" alt="Pair a tablet by matching the codes. A handwritten estimate of the error in a Taylor polynomial appears on both screens and stays with page 522.">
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

[macOS · Apple silicon](docs/install.md#build-on-your-mac) · [Windows](docs/install.md#windows) · [Linux](docs/install.md#linux) · [Rillo 1.11.0](https://github.com/mkuziuk/rillo/releases/tag/v1.11.0) · [Build from source](docs/distribution.md#build-from-source)

**Coming from Folio?** [Install Rillo once](docs/install.md#update-rillo) to switch to the new repository. Rillo opens your existing library in place. The downloads keep their Folio filenames.

To try this checkout with Node.js 26, run `npm ci` and then `npm start`.

Reading, highlighting and notes work offline. For chat, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` once to sign in.

**[Full access](docs/guide.md#what-gets-shared) starts off for each book.** Enabling it lets Codex edit notes and books, run commands, use the network and read, change or delete files on your computer.

[Sync across computers](docs/guide.md#sync-across-computers) · [Updates](docs/install.md#update-rillo) · [Back up your library](docs/guide.md#keep-your-library) · [Demo sources and credits](docs/credits.md#readme-demos) · [Cover artwork](docs/cover-art.md)
