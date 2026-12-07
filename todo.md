# Earth Vision — TODO

## Done (2.0)
- [x] Fuse CMaps (web) and earth (3D globe editor) into one Vite + React + MapLibre app
- [x] Offline-first: installable PWA, all map assets bundled, worlds in IndexedDB, autosave
- [x] A+ World Map Editor `.map` import **and** export (round-trip tested)
- [x] Real Earth / Blank Earth templates from Natural Earth admin-1 regions
- [x] Topology engine: instant region transfers, exact borders, arc-based merges
- [x] Tools: select, paint (brush, eyedropper, whole-country), split, merge, cities
- [x] Country pages: flag upload, colour, stats (population follows regions), fields, notes, capital, annex, dissolve
- [x] Map looks: Political, Atlas (MillMint-style relief), Plain, Night; globe/flat; 3D terrain
- [x] Undo/redo, search, PNG/GeoJSON/.cmaps export, phone layout

## Done (2.2)
- [x] Home dashboard: main map on top with a picture, stats and largest nations; world cards; compact import
- [x] `.map` is the only export (lossless thanks to `earth_vision.json`); `.cmaps` stays readable
- [x] Fantasy Earth generator, random flags & names, flag gallery and full-size flag view
- [x] Advanced tools: population from real-world data, heal borders, recolour, capitals, flags for all…
- [x] Android: share-sheet exports, back button, safe areas, touch modes, app icon & version
- [x] Faster: editor loaded on demand, flags encoded in parallel, thumbnails off the critical path

## Done (2.3 – 2.7)
- [x] Living water: sea-floor colours, GPU water surface, coastal surf
- [x] Selection bubble, docked details, flag maker, loading veil
- [x] Android release signed with a permanent key
- [x] Spark UI kit re-skin

## Done (2.8)
- [x] Android: open `.map` files straight from the file manager ("Open with Earth Vision")
- [x] Alliances editor, alliance map view and legend
- [x] Natural borders: the brush stops at rivers and mountain crests, regions are cut along them
- [x] Hide the tools to enjoy the map (with a globe spin)
- [x] Brush outline, country labels placed once per stroke (faster painting)

## Done (2.14)
- [x] A click selects the region; the country is one more click away
- [x] Lore with [[links]] on countries, regions, cities and pins; "mentioned in"
- [x] Draw tool: new land, roads, railways, trade routes, sea lanes, fronts, claimed borders, names, pins; sink regions
- [x] Occupied land (stripes), states & provinces, vassals and realms
- [x] Colour the map by any figure / field / realm / state, with a legend
- [x] Statistics window (rankings, comparisons); world stats on the home screen
- [x] Poster export (cartouche, legend, compass rose, scale bar)
- [x] Drag country names; curved names along long countries
- [x] Find & replace
- [x] Data layers from free sources (reefs, glaciers, peaks, plates, time zones, quakes, NASA events…)
- [x] Relief tiles at zoom 5 (1:10m source)

## Done (2.15)
- [x] Elevation to zoom 6 (lossless WebP), two-light hill shading, height tint with white peaks

## Done (2.16 – 2.17)
- [x] A gradient per country: base colour, custom gradient or flag colours; smooth logarithmic height scale
- [x] Coasts: flat lowest ground (no dark blotches), snap coasts to the detailed coastline
- [x] Brush: lasso, cut regions (brush and lasso take only what they cover), lasso clings to rivers

## Done (2.18)
- [x] Interfaces reorganised: one Tools menu, grouped layers, country page in tabs, folded brush options
- [x] Split tool lasso: circle land to make it its own region

## Done (2.20 – 2.21)
- [x] Timeline of chapters to look back at, replay and return to; measure tool
- [x] Cities: density colours, picture export, list of built cities, redraw only what changed
- [x] Cities: real rail network import (metro, tram, RER), a city grows ring after ring, phone layout
- [x] Cities up close: real or hand-drawn districts (numbered, populated, merged), metro / tram / train / bus lines with stations and interchanges, on a street map

## Done (2.33)
- [x] City plans on the world map: quarters, transit and streets drawn when zoomed in, for the cities given a plan; toggles per plan and per layer
- [x] Grow a city commune by commune on the map; real lines picked one by one (buses on demand); stations dragged; old city views dropped from saves
- [x] Phones: bottom bar fits 320 px, map buttons at the top right, grouped More sheet with Save & share, sheets dragged up or down, wide search results, Undo in toasts

## Done (2.36)
- [x] Settings → Claude: own API key (kept on the device), model choice, usage & cost counter
- [x] The prompt in editable parts (warmer, far more detailed by default): edit, reorder, switch off, add your own, preview
- [x] Chat with Claude beside the map (I): reads the world and changes everything — lore, borders, countries, flags (it draws SVG), arms, provinces, occupations, roads / fronts / pins, cities, city plans (real quarters and towns from OpenStreetMap, or drawn), transit (real lines brought in, or invented), figures, timeline chapters, proposals to review; one undo per answer
- [x] One-tap lore on every country, region and city: write, expand, rewrite, shorten, darker, legend, harmonise shared history
- [x] Lore window sends requests directly, or writes every batch on its own

## Done (2.37)
- [x] Talk to a historian, diplomat, citizen, ruler, rebel or merchant of any country, in character
- [x] Fill every country's details at once (leader, language, currency…), in agreement with the lore
- [x] Names of a country's regions and cities in its own language, consistent from place to place
- [x] Claude looks at the map (a picture) to judge borders, enclaves and colours; attach the map to any question
- [x] A whole world from one sentence ("What if Rome never fell?"), from the home screen
- [x] Travel guide of a city, with its plan and transit drawn, saved to its lore or downloaded

## Next
- [ ] Wars & events: front lines and battles tied to dates on the timeline
- [ ] Relief at zoom 6 (would need a finer source than Natural Earth)
- [ ] Native desktop wrapper (Tauri) once a Rust toolchain is installed — the PWA covers offline use meanwhile
