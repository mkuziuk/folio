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

<picture>
  <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="docs/library-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/library.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/library-dark.webp">
  <img src="docs/library.webp" alt="Dragging Moby Dick into the Adventure folder in Rillo’s sidebar, then opening the folder to find the book.">
</picture>

Start with your own books or choose **Settings → Starter books → Add** for ten classics. Drag a cover into a folder or choose **Recently opened** in the toolbar. Pick a book from **Reading** to return to the page, notes and conversation you left open.

## Why does a wider swing take longer?

Use **Select area** on the left plot in [*Notes on Diffy Qs*, Figure 8.8](https://www.jirka.org/diffyqs/diffyqs.pdf#page=367). At 60°, the pendulum takes **7.32% longer** to complete a cycle than the small-angle model predicts. Click **p. 366** in the reply to see the integral.

<picture>
  <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="docs/pendulum-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/pendulum.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/pendulum-dark.webp">
  <img src="docs/pendulum.webp" alt="Selecting the pendulum graph, asking Codex about the blue curve and following its citation to the integral on page 366.">
</picture>

## Check the approximation

Bernoulli’s formula in [*Kissing the cheeks of Huygens*, §5.2](https://pure.uva.nl/ws/files/177958750/Kissing_the_cheeks_of_Huygens.pdf#page=10) gives **6.85%**. Save the calculation as a page note and ask about the missing term. The next term brings the estimate to **7.28%**. Open **Notes** over the page to compare your work with the reply. Click the page to dismiss the panel. Your zoom stays the same.

<picture>
  <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="docs/study-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/study.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/study-dark.webp">
  <img src="docs/study.webp" alt="Saving a LaTeX page note with the 6.85% estimate, then comparing it with the 7.28% estimate in the Codex reply.">
</picture>

[Select a figure](docs/select-area.gif) · [Explore an interactive graph](docs/guide.md#explore-an-interactive-graph) · [Sketch the error in *Active Calculus*](docs/canvas-notes.gif) · [Write a formula](docs/math-notes.gif) · [Compare sources](docs/compare-sources.png)

*The examples use [real textbooks and a paper](docs/credits.md#readme-demos) with scripted Codex replies.*

## Install

[macOS · Apple silicon](docs/install.md#build-on-your-mac) · [Windows](docs/install.md#windows) · [Linux](docs/install.md#linux) · [Rillo 1.10.2](https://github.com/mkuziuk/rillo/releases/tag/v1.10.2) · [Build from source](docs/distribution.md#build-from-source)

**Coming from Folio?** [Install Rillo once](docs/install.md#update-rillo) to switch to the new repository. Rillo opens your existing library in place. The downloads keep their Folio filenames.

To try this checkout with Node.js 26, run `npm ci` and then `npm start`.

Reading, highlighting and notes work offline. For chat, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` once to sign in.

**[Full access](docs/guide.md#what-gets-shared) starts off for each book.** Enabling it lets Codex edit notes and books, run commands, use the network and read, change or delete files on your computer.

[Updates](docs/install.md#update-rillo) · [Back up your library](docs/guide.md#keep-your-library) · [Credits](docs/credits.md) · [Cover artwork](docs/cover-art.md)
