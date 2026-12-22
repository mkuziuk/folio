# Rillo credits

## README demos

The [README demos](../README.md), the [interactive graph demo](guide.md#explore-an-interactive-graph) and still images adapt the following works with cropped pages, annotations, plots and calculations. These demo images are available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

- **Pendulum graph.** Jiří Lebl, [*Notes on Diffy Qs: Differential Equations for Engineers*](https://www.jirka.org/diffyqs/), [version 6.12](https://github.com/jirilebl/diffyqs/releases/download/v6.12/diffyqs.pdf), pp. 366–367, Figures 8.7 and [8.8](https://www.jirka.org/diffyqs/html/nlinapps_section.html#fig_TvsT0). © 2008–2026 Jiří Lebl. Adapted under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- **Sine and its Taylor polynomials.** Matthew Boelkins, with David Austin, Christina Safranski and Steven Schlicker, [*Active Calculus*, second edition](https://activecalculus.org/wp-content/uploads/2025/08/acs2e-8-7-25.pdf#page=522), Figure 8.2.2 (PDF page 522). © 2012–2025 Matthew Boelkins. [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- **Bernoulli’s approximation.** Marthe Schut, Paul Schut and André Heck, [*Kissing the cheeks of Huygens*](https://doi.org/10.1088/1361-6552/acd612), *Physics Education* **58** (2023) 045006, [p. 9, section 5.2](https://pure.uva.nl/ws/files/177958750/Kissing_the_cheeks_of_Huygens.pdf#page=10). DOI 10.1088/1361-6552/acd612. © 2023 The Authors. Published by IOP Publishing Ltd under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The README demos use temporary libraries, the light theme and still images for reduced motion. The graph and tablet demos were recorded offscreen for Rillo 1.11.0. The LaTeX note was recorded in Rillo 1.10.2 and the separate [source comparison](compare-sources.png) in Folio 1.8.2.

The tablet demo pairs a second browser with Rillo on the same computer. The tablet frame and pen pointer were added to the recording. At x = 1, the cubic Taylor polynomial for sine gives 1 − 1/6 ≈ 0.833. The handwritten estimate compares it with sin(1) ≈ 0.841, a difference of about 0.008.

The scripted Codex replies run as interactive HTML in the reader. The [graph in the reading guide](guide.md#explore-an-interactive-graph) also follows the light or dark theme. Both graphs measure the increase relative to the small-angle prediction. For the relative error on the right in Figure 8.8, Lebl divides by the true period.

At a 60° release, evaluating Lebl’s integral gives a 7.32% increase. The leading correction in the paper gives (π/3)² / 16 ≈ 6.85%. Adding the next term, 11(π/3)⁴ / 3072, brings the estimate to 7.28%.

## Rillo artwork

The [Rest icon](../resources/icon/Rest.png) is an original illustration of a sleeping armadillo generated with the built-in image tool. Its curved bands echo a stack of pages. The [wordmark](../resources/icon/wordmark.svg) uses custom lettering. The [dark appearance](../resources/icon/rest-mask.svg) uses a mask over the same artwork. The README captures the brief blink from the empty shelf and Codex chat. It shows a still image when reduced motion is enabled.

## Included reading

The starter shelf includes complete editions from [Standard Ebooks](https://standardebooks.org/), with the original colophons, illustration credits, and rights notices. Each link below identifies the precise source revision used to assemble that EPUB.

| Book                              | Author              | Edition source                                                                                                                                          |
| --------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Moby Dick                         | Herman Melville     | [3303b6a7d](https://github.com/standardebooks/herman-melville_moby-dick/tree/3303b6a7dccbcb9e341819ba4cc840b38b36907f)                                  |
| The Great Gatsby                  | F. Scott Fitzgerald | [e20e2dea2](https://github.com/standardebooks/f-scott-fitzgerald_the-great-gatsby/tree/e20e2dea21971a51c56f64fb2614941e90c695a2)                        |
| Meditations                       | Marcus Aurelius     | [a8e3ffe80](https://github.com/standardebooks/marcus-aurelius_meditations_george-long/tree/a8e3ffe8052874d427f01713512837829495b5f4)                    |
| Alice’s Adventures in Wonderland  | Lewis Carroll       | [22e957778](https://github.com/standardebooks/lewis-carroll_alices-adventures-in-wonderland_john-tenniel/tree/22e95777836f210049106f953983af7fc13cf40a) |
| Walden                            | Henry David Thoreau | [73623f64b](https://github.com/standardebooks/henry-david-thoreau_walden/tree/73623f64b08fbb42c5c5fee2a057f3e5e8b69dfa)                                 |
| The Time Machine                  | H. G. Wells         | [fbd98543d](https://github.com/standardebooks/h-g-wells_the-time-machine/tree/fbd98543d4195ffdd8dbb90facb4309223bcb147)                                 |
| Frankenstein                      | Mary Shelley        | [ada1de283](https://github.com/standardebooks/mary-shelley_frankenstein/tree/ada1de28360d7392f761c68af9fea2bc9bb4f3a5)                                  |
| Pride and Prejudice               | Jane Austen         | [91ffbebc8](https://github.com/standardebooks/jane-austen_pride-and-prejudice/tree/91ffbebc833e7e4d06730afbb81a6024dc92e7cc)                            |
| The Adventures of Sherlock Holmes | Arthur Conan Doyle  | [c01033faf](https://github.com/standardebooks/arthur-conan-doyle_the-adventures-of-sherlock-holmes/tree/c01033faf1a518ce2d24cc1bfa0f7b96c6a370a4)       |
| The Picture of Dorian Gray        | Oscar Wilde         | [fddca514b](https://github.com/standardebooks/oscar-wilde_the-picture-of-dorian-gray/tree/fddca514b83fea1926433e29546e1f814f7d1068)                     |

These editions include Standard Ebooks’ [CC0 dedication](https://creativecommons.org/publicdomain/zero/1.0/). The public-domain statements in the editions refer to the United States. Copyright terms elsewhere may differ.

Nine custom shelf jackets were generated for Rillo. _Pride and Prejudice_ displays the original Standard Ebooks jacket. The artwork appears on the shelf only. It does not replace the artwork in the books. See the [artwork and prompts](cover-art.md).

## Software

Rillo uses Electron, React, Radix UI, and Lucide. Thanks to the maintainers of [foliate-js](https://github.com/johnfactotum/foliate-js), [PDF.js](https://github.com/mozilla/pdf.js), [djvu-rs](https://github.com/matyushkin/djvu-rs), [Mammoth](https://github.com/mwilliamson/mammoth.js), zip.js, libarchive.js, fflate, DOMPurify, unified, remark, rehype, highlight.js, CodeMirror, KaTeX, and their dependencies. Apple Vision performs text recognition on macOS. Windows and Linux include [Tesseract.js Core](https://github.com/naptha/tesseract.js-core) and [English and Russian language data](https://github.com/naptha/tessdata) for offline recognition. Rillo also uses [UTIF](https://github.com/photopea/UTIF.js) for TIFF images. The optional reading companion uses your own installation of Codex CLI.

The packaged application includes `Notices.txt` and `LICENSES.chromium.html` under `Contents/Resources` on macOS and `resources` on Windows and Linux.
