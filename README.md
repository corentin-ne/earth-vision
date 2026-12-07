# Earth Vision

Build and reshape your own world on a 3D globe: thousands of regions you can hand from one country
to another, flags, capitals, cities, populations and notes — with a map as pretty as an atlas.
Runs in the browser **and fully offline** as an installable app (desktop or phone).

It fuses the earlier **CMaps** (MapLibre web map) and **earth** (Expo 3D globe editor) projects;
their code is kept under [`legacy/`](legacy/).

## What you can do

- **Open your A+ World Map Editor `.map` files** (drag & drop) — countries, regions, flags, colours,
  population/GDP, leader/language fields, cities & capitals, water labels and alliances are all read.
  **Export back to `.map`** at any time, so both apps stay in sync.
- Start from **Real Earth** (today's ~250 countries over ~4,600 admin-1 regions), a **Fantasy Earth**
  (invented nations with names, flags and capitals grown over real land), a **Blank Earth** where every
  region is unclaimed, or a **Historical Earth**: the states of a year from 323 BC to 1994 (Rome, the
  Mongols, 1815, the eve of 1914…), colonies as vassals of their metropole, from the open
  historical-basemaps dataset (downloaded once, then kept offline).
- A home dashboard with your **main map** on top (picture, stats, largest nations) and your other worlds
  below; pin any world as the main one, rename, duplicate, export or delete it.
- **Paint** regions into a country by dragging (`B`): adjustable brush, `Alt`+click to pick a country,
  `Ctrl`+click to take a whole country, hold `Space` to pan. One stroke = one undo step.
  **Draw to claim** with the **lasso**: draw any shape and it fills with the country's colour as
  you go. Choose what it takes — the *exact shape* (regions on its edge are cut, so a country can
  push into another along any line you like), the *regions* inside, or whole *countries* — and
  whether the part over the sea becomes new land. Circling an island takes just the island.
  A lasso takes everything inside a loop you draw. With **Cut regions** on, the brush (at its
  pixel size) and the lasso take only the land they cover: regions on the edge are cut in two, so
  you can claim half a province or carve an enclave. With natural borders on, a lasso drawn along
  a river or crest clings to it.
- **Select** (`V`) a country to open its page: rename, recolour, upload a flag, edit stats and text
  fields, notes, capital, annex it into another country or dissolve it. Click a region inside it to
  rename it, move it to another country or make it a new country. `Shift`+click to select several
  regions, then give them away, merge them into one region or found a new country.
- **Split** (`K`) regions along a line you draw; borders stay exact with the neighbours.
  Or switch it to **Lasso** and circle an island, a peninsula or any piece of land: it becomes a
  region of its own (an island comes off exactly along its shore), selected and ready for
  *New country here*.
- **Cities** (`C`): add, drag, rename, hide, set as capital.
- **City plans**, right on the world map: pick a city and tap **Plan** (or *Create the plan* on
  its page). Zoom in and its quarters, its transit lines and, closer still, its real streets are
  drawn on the map itself — no separate screen. Only the cities you choose get a plan; each one
  can be hidden, and the *Cities* page of the Map panel switches plans, quarters, transit,
  streets and density on or off everywhere. Zoomed in on a city, a chip names it and toggles its
  quarters and lines in one tap.
  - **Quarters**: a new plan starts with the city's *real* quarters from OpenStreetMap (the
    arrondissements of Paris, named as in the city — "17e Arrondissement", numbered 17 — and
    called *Arrondissements* when they all say so). **Grow the city**: the towns around it show
    dashed on the map; tap them in (or out again), every town taken brings its own neighbours
    within reach, a tap further out fetches the town there — so the city grows commune by
    commune as far as you like. Towns or finer quarters, one switch away. Or **draw** a quarter
    of your own — drawn over others it is cut out of them, with its share of their people.
    Rename, number, colour them, write their lore, share the city's population among them,
    colour them by density.
  - **Transit**: **Real lines** lists the metro, tram and suburban rail lines (RER, S-Bahn…)
    that run there, from OpenStreetMap, with their colours, termini and stops — all ticked, untick
    the ones you don't want — and the **buses** on demand. Or make your own metro, tram, train
    or bus line: tap the map where its stations go (named after the nearest street), tap the line
    to add a stop between two, tap another line's station for an interchange, drag a station to
    move it. Hide lines one by one or a whole kind at once; lines sharing a stretch run side by
    side; a line can be a circle line, and tells its length and ride time.
  - Tap a quarter, a line or a station on the map for its card. Search finds them too.
  - Everything is undone with `Ctrl+Z` (big removals say so, with an *Undo* button) and travels
    in the `.map` file. The real quarters, lines and streets need a connection.
- Populations travel with the land: they are stored per region and summed per country.
- Living water: the sea is coloured by the real sea-floor depth (pale shelves, deep trenches) and its
  surface is a small GPU shader — drifting swell lit by the sun, with glints — that costs next to nothing
  (throttled, paused when idle or hidden; toggle *Animated water*).
- Click a country, region or city: a bubble shows its flag and name and the map glides it into view;
  *Details* docks its full page beside the map (below it on phones) and frames it in what stays visible.
- **Flag maker**: pick a layout, the colours of each part and an emblem (star, stars, sun, crescent),
  with a live preview — or let it surprise you and tweak from there.
- Four map looks — **Political** (colours + hill shading), **Atlas** (MillMint-style physical relief
  with fine borders), **Plain** (A+ style) and **Night** — on a globe or a flat map (`G`), with
  optional 3D mountains, rivers, lakes, urban areas, graticule…
- **Natural borders** (`N`): the brush stops at rivers (big ones or all) and mountain crests. A region a
  river or crest runs through is cut exactly along it and only your side is taken — France can claim
  Germany up to the Rhine, Spain stop at the Pyrenees. With *Whole country* you take a country up to
  them in one click; *Cut at rivers & crests* on a region page cuts it without painting. *Snap a
  border to rivers* (a country's page) moves a whole border onto the rivers and crests near it, or the stretch
  inside a loop you draw; the regions it cuts are put back together afterwards (same names), and a
  small piece that changes hands joins a region of its new country.
- **Alliances**: found one, name and colour it, add or remove members (world panel or a country's
  page); the shield button (`U`) colours the map by alliance, outlines each one and greys out the rest.
- **Country first, then region**: a click on the map selects the country under it; a click inside
  the selected country picks the region (its page shows *Part of …*), and a click on that region
  again goes back to the country. Clicking a country's name selects that country.
- **Lore** on every country, region, city and pin, with `[[links]]`: write `[[France]]` or
  `[[Paris|the capital]]` and it becomes a link to it (suggestions appear as you type); pages list
  where they are *mentioned*. `## Title` lines make sections (one tap adds the usual ones: origins,
  borders, people & language, government, relations, culture).
- **What the map knows** (a country's Lore tab): where its land lies in the real world (today's
  countries and divisions under it), the land of its real counterpart that others hold here, and every
  border with the regions on each side and the real place each one is. A region's page names the real
  division under it. Works for any world drawn over the real Earth, offline.
- **Claude, with your own API key** (Settings, the ⚙ on the home screen or the World menu): paste a
  Claude Platform key (kept on the device only) and pick the model. Then:
  - **Chat with Claude** beside the map (`I`): it reads the world and changes anything — lore and the
    shared history of several countries, borders, new countries, flags (it can draw them in SVG), coats
    of arms, provinces, occupations, roads / fronts / pins, cities, city plans (real quarters and towns
    from OpenStreetMap, or drawn) and transit (real lines brought in, or invented), timeline chapters,
    proposals to review. Each answer is one undo step.
  - **One-tap lore** under every country, region and city: write, expand, rewrite, shorten, darker,
    add a legend, and *Harmonise* (the neighbours' lore made to agree).
  - The lore window **sends** requests itself, or writes every batch in turn.
  - **Talk to someone of a country** (a historian, diplomat, citizen, ruler, rebel or merchant), who
    answers in character, with its views and its grudges.
  - **Fill every country's details** at once, **names in a country's own language** for all its
    places, **Claude looks at the map** (a picture) to judge how it reads, a **travel guide** of any
    city with its plan drawn, and **a whole world from one sentence** (home screen, *New world*).
  - **The prompt is editable part by part** (Settings → Prompt): tone, style, history, geography,
    shared history, your own rules; switch parts off, reorder, preview.
- **Write lore with Claude** (Lore tab, World menu): Earth Vision writes a request with all of that,
  the world's **premise** (World panel) and the lore already written next door; paste it into Claude,
  paste the answer back. The answer comes in blocks (`=== COUNTRY FRA | France`, details as
  `Field: value`, `## Sections`, `=== END`): a preview shows what each country gets, *Keep* adds
  only what is missing, *Replace* rewrites, and one undo puts it all back. Several countries go in one
  request, neighbours together, so their stories agree; a long list goes request after request.
- **Encyclopedia** (`E`): every country as an article — flag, outline, facts, details, lore with its
  sections, the regions with lore of their own, what mentions it — its links leading from article to
  article. Full screen, like any window (the ⤢ button) and the details panel.
- **Proposals** (World menu): a set of proposed changes to review one by one — each with its
  reasons (a report in markdown, one heading per proposal) and what it does to the map (a plan, one
  action per line: give regions to a country, merge, cut a region along a drawn outline, rename, new
  country and capital, population, cities, snap a border onto rivers and crests). *Review on the
  map* shows them one card at a time over the map, each change drawn on the map as you get to it
  (*Before* / *After* to compare): swipe right or ✓ to accept, left or ✕ to refuse, ↓ for later
  (or the arrow keys), and a summary closes each part. A proposal that needs another comes with it,
  and choosing a variant swaps it for the one accepted before. Decisions are saved in the world,
  every one goes through undo (↶ on the card undoes the last one), an accepted proposal can be
  *taken back* later (with a warning if those places were edited since), and *Lore* asks Claude to
  rewrite the countries it touched. *Copy my decisions* gives
  the list back to whoever wrote them. Add proposals from report and plan files.
- **Draw** (`D`): raise **new land** (click around it over the sea: it fits exactly against the coast
  it touches), draw **roads, railways, trade routes, sea lanes, front lines and claimed borders**,
  place **names** (seas, mountain ranges, regions — size, angle, colour) and **pins** (battles,
  treaties, ruins, temples, ports…, each with its story). Drag names and pins to move them. Regions
  can be **sunk** into the sea.
- **Occupation**: a region can be *occupied by* another country while its owner keeps the claim —
  drawn as stripes in the occupier's colours; the country page lists what it holds and has lost.
- **States & provinces** inside a country (dashed borders), and **vassals**: give a country an
  overlord; *Realms* colours vassals in their overlord's colours.
- **Colour the map by** (layers panel): any figure in classes (population, density, GDP per person,
  area…), any text field as categories (language, government…), realms or states — with a legend.
- **Measure** (`M`): click along a path for its length in km; three points or more also give the
  area they enclose.
- **Statistics** (`S`): rank every country by any figure, or compare several side by side. The home
  screen sums up the world (land, claimed share, people, cities, alliances…).
- **Poster** (Export menu): the view in 2–4× resolution — or just one country or the selected regions,
  everything else faded — as an atlas page (title cartouche, legend, compass rose, scale bar), a
  **country sheet** (a big title top left with the flag, coat of arms and key facts) or a minimal
  full-bleed print, in classic, modern or antique (aged paper) style.
- **Drag a country's name** to place it by hand; **curved names** (layers panel) bend the names of
  long countries along their shape, atlas style.
- **Find & replace** (`Ctrl+H`) across country, state, region and city names, details, lore and map
  names, with a preview, as one undo step.
- **Find your way around**: the tool rail holds every way of working on the map (select, paint,
  split, cities, draw, measure); the **Map panel** (`L`) everything about how it looks (style,
  what the countries are coloured by — figures, realms or alliances —, names, borders, land,
  sky & sea, real-world data); the **World menu** what concerns the whole world (statistics,
  flags, name generator, find & replace, repair & automate); **Save & share** the .map file, pictures
  and posters.
- **Data layers** (Map panel › Data, `O`) from free, open sources: coral reefs, glaciers, ice shelves, mountain ranges
  and deserts, peaks, tectonic plates, time zones, ports, airports, live earthquakes (USGS) and
  natural events (NASA EONET). Each downloads once, then works offline.
- Sharper relief: zoom 5 tiles from Natural Earth's 1:10m shaded relief.
- **Sea level** (Map panel › Sky): a slider from −130 m to +100 m. Lower it and the shelves come up
  (Doggerland, Beringia, Sundaland at the ice-age −120 m); raise it and the land floods — but only
  once the sea spills over the hills around it, so the Dead Sea or the Caspian shores stay dry while
  the polders go under at once (spill heights precomputed by `scripts/build-sealevel.py`). *Make it
  permanent* turns the new coasts into the world: new land goes to the country whose coast it
  touches, drowned land is cut off and sunk, as one undo step.
- **Antique** look: aged paper, washed colours, engraved water lines along the coasts.
- **Contours** (Tanaka's lit contour lines), **atmosphere halo** around the globe, **night lights**
  (NASA Black Marble), **climate zones** (Köppen–Geiger, Beck et al. 2018, with a legend),
  **winds** (NCEP/NCAR 1991–2020 mean) and the great **ocean currents** (warm in red, cold in blue)
  animated as drifting trails — all options in the Map panel.
- **Rivers at their real width**: each river widens downstream as tributaries join (from the length of
  the network upstream, `scripts/build-river-flow.py`).
- **Coats of arms** (country page › Look): shield, division, ordinary, charges, tinctures that follow
  the rule of tincture, crown and motto, with the blazon written out — or *Surprise me*.
- **Name generator** (World menu): names of countries, cities, regions, rivers, mountains and people
  in 18 cultures (Latin, Norse, Slavic, Arabic, Japanese, Nahuatl, Elvish…), preset to the culture
  of the place you are looking at.
- **Cities through history** (Repair & automate): the populations of ~1,700 cities from 3700 BC to
  AD 2000 (Reba et al. 2016): update your cities' figures for a year, add the cities of that time
  you lack, or both.
- **Height colours**: every country's land is a smooth gradient that follows the terrain, from
  its lowest ground through the hills to the peaks, on a logarithmic scale (20 m against 40 m
  shows as clearly as 2,000 m against 4,000 m), from elevation data down to zoom 6. On a
  country's page choose how it is coloured: a **base colour** (shaded by height: deeper
  lowlands, white peaks), a **gradient** of your own (lowlands, hills, peaks) or its **flag**
  (the flag's main colours, darkest on the plains). *Flag colours for every country* in the
  layers panel tries the flag look on the whole map at once. Classic *hill shading* is still
  there, off by default.
- **Hide the tools** (`H`): just the map, with a slow spin of the globe if you like. `H` or `Esc` brings
  everything back.
- **Snap coasts to the real coastline** (Advanced): the regions' simplified shores are replaced by
  Natural Earth's detailed coastline (bays, firths, islands), for the selected country or the
  whole world, leaving the borders between regions untouched.
- **Advanced** tools (`A`): recalculate population for the current borders from real-world data (or
  spread each country's total by area), heal map borders (snap borders that almost line up), tidy stray
  pieces and holes, recolour the map so
  neighbours differ, choose capitals (a real capital first, on worlds drawn over the real Earth), draw
  flags for every country, re-centre names, remove empty countries.
- **Flags**: a gallery of the world's flags (`F`), a full-size view to browse them, upload or roll a random one.
- Search (`Ctrl+K`), undo/redo (`Ctrl+Z` / `Ctrl+Y`), autosave, a library of worlds, `.map` download
  (`Ctrl+E`) or *Share .map…* (where the device can share files), PNG snapshots (`P`) and GeoJSON
  export. `?` lists every shortcut.
- On a phone / the **Android app**: tap a `.map` in your file manager to open it in Earth Vision; touch
  buttons for pick-a-colour, whole-country fill and multi-select,
  the back button steps out of panels; downloads go straight to *Documents/Earth Vision* (*Share .map…*
  opens the share sheet to send it or save it to Drive).
  One bar along the bottom (the tools, the world, *More*: explore, tools, map, save & share) that fits
  even 320 px screens; the map's own buttons (layers, globe) float at the top right; pages slide up from
  the bottom and are dragged up to fill the screen or down to give the map back.

## Use it

```bash
npm install
npm run dev
```

Open the printed URL. To **install it as an offline app**, open the deployed site (or `npm run preview`)
in Chrome/Edge and choose *Install app* (on a phone: *Add to Home screen*). Every map asset — relief
tiles, elevation, fonts, flags, Natural Earth layers — ships with the app, so it never needs the
network after the first load. Worlds are stored in the browser (IndexedDB); export them as `.map`
from the home screen. Every `.map` Earth Vision writes opens in A+ World Map Editor, and also carries an
`earth_vision.json` (ignored by A+) with what A+ cannot store — notes, exact region populations, city
sizes — so nothing is lost on a round trip. Old `.cmaps` backups still open.

### Put it on a website

```bash
npm run build
```

Upload the `dist/` folder to any static host (GitHub Pages, Netlify, Cloudflare Pages, a plain web
server…). All paths are relative, so it also works from a sub-folder.

### Android app

Every push to `main` builds an APK on GitHub Actions and attaches it to the release. It is a release
build signed with a permanent key (repository secrets `ANDROID_KEYSTORE_B64` and
`ANDROID_KEYSTORE_PASSWORD`), so each new APK installs over the previous one. Keep a backup of that key:
an APK signed with another key cannot update the installed app (it has to be uninstalled first). To build one locally
(needs the Android SDK):

```bash
npm run android            # build, sync and set up android/ (icon, version)
cd android && ./gradlew assembleDebug
```

To build a world into the app, set `BUNDLE_MAP=path/to/world.map` for the build. On its first start, the
app adds that world to the home screen, pinned at the top, and leaves the other worlds alone. Keep such
APKs to yourself: anyone who has the file has the world.

## How it works

| Piece | Where |
|---|---|
| World model, undo/redo, all editing operations | [`src/world/store.ts`](src/world/store.ts) |
| Shared-border topology: borders, country shapes, neighbours | [`src/geo/engine.ts`](src/geo/engine.ts) |
| Region splitting, and cutting along rivers and crests | [`src/geo/split.ts`](src/geo/split.ts), [`src/geo/barriers.ts`](src/geo/barriers.ts), [`src/world/natural.ts`](src/world/natural.ts) |
| A+ `.map` import/export (a zip whose header reads `A+WM`) | [`src/io/amap.ts`](src/io/amap.ts) |
| MapLibre rendering & map tools | [`src/map/`](src/map/) |
| Cities up close: districts, transit lines, real areas from OpenStreetMap | [`src/world/city.ts`](src/world/city.ts), [`src/map/cityMap.ts`](src/map/cityMap.ts), [`src/io/osm.ts`](src/io/osm.ts) |
| UI | [`src/ui/`](src/ui/) |
| Look: Spark UI kit tokens and components, SchneiderPocket's corners, lit rim and condensed titles | [`src/theme/spark.css`](src/theme/spark.css), [`src/ui/rimlight.ts`](src/ui/rimlight.ts) |

Regions are kept as a TopoJSON topology, so each border is stored once and knows the region on each
side. Moving a region to another country therefore never clips polygons: country borders are just the
arcs whose two sides have different owners, and fills are recoloured through MapLibre feature state.
That is what keeps painting instant even with thousands of regions.

### Rebuilding the bundled map data

The files in `public/data`, `public/tiles` and `public/fonts` are generated; to regenerate them:

```bash
bash scripts/fetch-assets.sh        # downloads sources into .cache/
node scripts/build-assets.mjs       # Earth template, lakes, rivers, urban areas, sea names
python scripts/build-rasters.py     # relief + elevation tiles (needs numpy and Pillow)
python scripts/build-crests.py      # mountain crests: watershed divides over high ground (+ scipy)
```

## Tests

```bash
npm test                                   # geometry, split, undo/redo, editing operations
AMAP_FILE=path/to/world.map npm test       # + a full import/export round trip of a real .map
```

## Credits

Relief, borders, lakes, rivers and places: [Natural Earth](https://www.naturalearthdata.com) (public domain).
Elevation: Mapzen Terrain Tiles via AWS Open Data. Labels: Open Sans (OpenMapTiles font build).
City street maps: [OpenFreeMap](https://openfreemap.org) © OpenMapTiles, data from OpenStreetMap; real districts: © OpenStreetMap contributors (Overpass API).
Rendering: [MapLibre GL JS](https://maplibre.org).
