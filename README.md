# zotero-citegraph

Citation relationships in a clean force graph. Zotero 10+.

`A → B` means **A cites B**. One edge per pair. Real mutual citations get one
double-headed edge, not two arrows. Strategy conflicts are resolved by
confidence and chronology, never drawn twice.

## Install

```
make xpi
```

Zotero → Tools → Plugins → ⚙ → Install Plugin From File →
`build/zotero-citegraph-<version>.xpi`. (Side-loading into `extensions/` is not
enough; Zotero only loads what the plugin manager registers.)

## Use

Right-click a collection or selected items → **Show Citation Graph**.

Top bar: search · Rebuild · Fetch OpenAlex · Export CSV · size-by · color-by · ghosts.
That is the whole control surface. No physics sliders.

Papers sit near the papers they share references and citers with, not near what they cite: most papers in a field cite the same few hubs, which would pull everything into one ball. Color → **group** (the default) colors each group of related papers and labels it with words its titles share. Citation links stay faint until you hover or click a paper.

Hover a node for title, authors, year, DOI, PDF badge, cited-here.
Hover an edge for `A cites B` / `mutual citations`, provenance (`via`), confidence.

The item pane **Citations** section shows References / Cited by for the selected item, counting the papers of one collection that holds it, subcollections included. The section names that collection; a paper in no collection has no counts.

Offline strategies (always): pdf-links, text-doi, extra-doi, title-match.
OpenAlex only when you press **Fetch OpenAlex**.

**Export CSV** saves a row for each paper the graph was built from (the collection with its subcollections, or the selected items), linked or not: title, authors, year, DOI, how many of those papers it cites and how many cite it (a mutual citation counts for both), and its total citations in OpenAlex, which **Fetch OpenAlex** brings (the column is empty until then; a paper without a DOI has none). The file is UTF-8 with a byte order mark, as Zotero's own CSV export writes it, so Excel opens it with accents intact.

## Develop

```
make test          # edge merge / year-guard / conflict unit tests
make check         # unit tests + live suite in an isolated Zotero
make xpi           # zip an XPI into build/
make dev           # source install (quit Zotero first)
make run           # zotero -purgecaches — use after every edit
scripts/selftest.sh        # throwaway profile under /tmp — empty library
scripts/test-zotero-setup.sh  # clone library into ~/.local/share/citegraph-test
```

Live tests never touch your profile or installed plugin. They run a second
Zotero on `~/.local/share/citegraph-test/` (hardlinked PDFs, private sqlite
and other files) headless, so nothing shows on your screen. A PDF there is
the same file as in your library: never rotate or delete its pages, or use
Import Annotations, in the test Zotero. Re-run `scripts/test-zotero-setup.sh`
after big library changes so the copy sees new items (`--fresh` recopies
everything).

Dev loop (official method): quit Zotero → `make dev` once → `make run`.
After edits: quit → `make run`. Release path is still `make xpi` + Install
Plugin From File, or `make release`.

Cache: `<Zotero data dir>/citegraph/openalex.json`.

Updates: GitHub `releases/latest/download/updates.json` via `make release`.
Zotero polls that URL (same as zotero-tray) and installs the new XPI from
`update_link`. Keep **Tools → Plugins → ⚙ → Update Add-ons Automatically**
on. Source installs (`make dev`) do not auto-update.

Gotchas: [issues labeled `gotcha`](https://github.com/jaehho/zotero-citegraph/issues?q=label%3Agotcha).
