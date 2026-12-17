# Folio credits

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

Nine custom shelf jackets were generated for Folio. _Pride and Prejudice_ displays the original Standard Ebooks jacket. The artwork appears on the shelf only. It does not replace the artwork in the books. See the [artwork and prompts](cover-art.md).

## Software

Folio uses Electron, React, Radix UI, and Lucide. Thanks to the maintainers of [foliate-js](https://github.com/johnfactotum/foliate-js), [PDF.js](https://github.com/mozilla/pdf.js), [djvu-rs](https://github.com/matyushkin/djvu-rs), [Mammoth](https://github.com/mwilliamson/mammoth.js), zip.js, libarchive.js, fflate, DOMPurify, unified, remark, rehype, highlight.js, CodeMirror, KaTeX, and their dependencies. Apple Vision performs text recognition on macOS. Windows and Linux include [Tesseract.js Core](https://github.com/naptha/tesseract.js-core) and [English and Russian language data](https://github.com/naptha/tessdata) for offline recognition. Folio also uses [UTIF](https://github.com/photopea/UTIF.js) for TIFF images. The optional reading companion uses your own installation of Codex CLI.

The packaged application includes `Notices.txt` and `LICENSES.chromium.html` under `Contents/Resources` on macOS and `resources` on Windows and Linux.
