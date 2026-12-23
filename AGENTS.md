# Rillo

## Design

- Keep it minimal and polished, like Apple Books.
- Give content priority. Avoid wasted space, redundant controls
  and unnecessary confirmation dialogs.
- Remember user preferences and restore state per book.
- Treat mathematics as a first-class experience throughout
  the reader, notes and Codex chat.
- Give Codex the same editing and annotation tools as the user.

## Development

- For substantial design decisions, show screenshot alternatives
  and recommend your favorite.
- Test offscreen. Never steal focus, switch Spaces or disturb
  the user's running app or personal library.
- Benchmark performance with large, realistic textbooks.
  Account for slower computers.
- Verify releases and upgrades on Apple silicon, Windows and Linux.

## Releases

- Follow [the release checklist](docs/distribution.md#releases). Before
  bumping the version, check that the latest published version and its
  exact tag commit are pinned in [the upgrade tests](tests/fixtures/updates/baseline.mjs).
- Push the final release branch. On the maintainer's Apple silicon Mac,
  run `npm run release:rehearse` and `npm run release:upgrades` in parallel.
  Leave both running so an unassigned Mac job can move to a disposable VM
  after two minutes. Use the documented hosted path if the Mac is offline.
- Wait for both to pass. Use a merge commit and verify that its tree matches
  the rehearsed branch. Rehearse again if the contents change or the two-day
  reuse window expires.
- For an authorized release, push the matching version tag, verify the
  published downloads and run both tagged upgrade checks.

## Documentation

- Keep the README short and visual.
- Demonstrate distinctive features using real math textbooks
  and research papers.
