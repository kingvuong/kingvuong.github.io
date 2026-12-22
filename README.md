# Kevin's Collection

An interactive browser for my vinyl collection, live at https://kingvuong.github.io.

- **Shelf**: the IKEA KALLAX (4x2, on its underframe) in 3D. Pick a cubby and flip through it record by record; each one slides out and turns to face you, with a 30-second soundbite.
- **Records**: every record with search, filters (cubby, genre family, decade) and sorting (shelf order, year, recently added, length, popularity, cover colour).
- **Artists** and **Genres**: bios, related artists already on the shelf, ones that aren't yet, genre families and tags.
- **Connections**: a map of artists or albums linked by shared genres and Deezer's related artists.
- **Stats**: how the collection grew, genres, release years, cubby contents, mainstream vs deep cuts, countries, labels, covers by colour.
- **Discover**: something from the shelf to put on now (surprise me, more like what you've opened lately, or dusty corners, by mood and length), new and upcoming releases from artists on the shelf, and artists to check out next with a preview.
- **Put it on**: a turntable page for the record you're playing: the sides, a timer, when to flip. The play is logged.
- **Listening**: plays by day, most played, records not played yet, stylus hours. Kept in the browser unless "Share across my devices" is on, which saves it to `data/diary.json` in this public repository.
- **Wishlist**: records to look for. Bookmark one on Discover or type it in; "Got it" moves it to the shelf.
- **Discogs** (with a Discogs token connected): compare the site with your Discogs collection, link each record to the pressing you own, add what's missing on either side, wantlist, live collection value and marketplace prices on record pages.
- **Edit**: add (scan the barcode or a photo of the cover with the phone camera, search, or type it), move (one, or several at once), fix or remove records from the site, put a record in an exact spot, and **Tidy up** records with something missing. With a GitHub token connected, each change saves to this repository on its own and is live about a minute later.
- **On a phone**: add the site to the home screen to open it like an app; the + button adds a record. The site also opens offline.
- **Sharing**: each record has a link (`/r/<id>/`) that previews with its cover.

The look is "Drive": a bright, quiet studio, with a dark version. The sun and moon button in the top bar switches between them and the browser remembers it; until then phones are dark and bigger screens light. One blue, Figtree at medium weight, and covers bring the rest of the colour. Every colour is a variable at the top of `assets/css/app.css`; `STUDIO` in `assets/js/views/shelf.js` has the matching 3D materials.

There is no build step. It's plain HTML, CSS and JavaScript (three.js for the shelf, d3 for charts, both in `assets/vendor/`).

## Where things live

| Path | What it is |
| --- | --- |
| `_data/collection.csv` | **The collection.** One row per record: Artist, Album, Location (cubby 1-8, or e.g. `Wall`), Art, Spotify, then the details of your own pressing when known: Barcode, Label, Catalog#, Format, Country, Pressed (year), Discogs (release id), MusicBrainz (release id). Scanning a record you already own fills these in, ready for a Discogs import later. Row order within a cubby is the order on the shelf, left to right. |
| `assets/img/` | Full-size covers (`<Artist><Album>.jpg`, 600x600). |
| `assets/thumbs/` | Small webp copies, made automatically. |
| `data/enriched.json` | Album info looked up automatically: year, genres, tracks with 30-second previews, label, length, popularity, Wikipedia summaries, cover colours, date added. Don't edit by hand. |
| `data/overrides.json` | Fixes for wrong matches (see below). |
| `data/discover.json` | New releases from shelf artists and artists to check out, for Discover. Made weekly by `scripts/discover.mjs` (the "Find new music" GitHub Action); don't edit by hand. |
| `data/diary.json` | Plays, favourites, wishlist and stylus, only if sharing is turned on. |
| `sw.js` | Keeps a copy of the site for offline use. `scripts/stamp.mjs` fills in its file list on deploy. |
| `scripts/` | The scripts that make thumbnails and look up album info. |
| `.github/workflows/enrich.yml` | Runs those scripts whenever the collection changes on main. |
| `.github/workflows/deploy.yml` | Publishes the site whenever main changes, and after new album info is committed. Needs **Settings → Pages → Source: GitHub Actions**. |

Cubbies are numbered like `assets/img/legend.png`: 1-4 across the top row, 5-8 across the bottom. Cubby 3 holds 7-inch singles, so the 3D shelf draws those smaller.

## Adding a record

**From the site:** open **Edit**, connect a GitHub token once (the page walks through it), then **Scan a barcode** or **Add by name**. With Discogs connected, the barcode is looked up there alone (name, cover and pressing); otherwise on MusicBrainz, Apple Music and Deezer. **Scan cover** reads the words on a cover photo (Tesseract, in the browser) and searches Discogs, sorting the covers that look like the photo first. Covers the browser can't copy are queued in `data/cover-queue.json` and downloaded by the "Fill in album info" workflow. Pick a cubby and it saves on its own (turn that off on the Edit page to save by hand).

**By hand:** add a row to `_data/collection.csv`, put the cover in `assets/img/`, push. Either way, the "Fill in album info" GitHub Action looks the new record up a few minutes later and commits the results.

## Fixing a wrong match

If a record picked up the wrong album info, add an entry to `data/overrides.json` keyed by `Artist — Album` exactly as in the spreadsheet (note the long dash):

```json
{
  "albums": {
    "Some Artist — Some Album": { "itunes": 123456789, "deezer": false, "mb": "<musicbrainz release-group id>", "wiki": "Wikipedia page title" }
  },
  "artists": {
    "Some Artist": { "deezer": 123456, "mb": "<musicbrainz artist id>", "wiki": "Wikipedia page title" }
  }
}
```

Numbers and ids pin the match; `false` means "this source has no match, stop looking". `"aka": "Other Title"` gives another name to search for (e.g. Sigur Rós's *( )* is also called *Svigaplatan*). Then delete that record's entry from `data/enriched.json` (or run the workflow with **refresh** ticked) so it's looked up again.

## Running locally

```sh
npm install          # only needed for the scripts
npx http-server .    # then open http://localhost:8080
node scripts/images.mjs    # thumbnails + cover colours
npm test             # checks on the collection file and the listening log
node scripts/enrich.mjs    # album info (takes ~30 min the first time, seconds after)
```

Album info comes from the Apple iTunes Search API, Deezer, MusicBrainz and Wikipedia. Previews are Apple's 30-second clips.
