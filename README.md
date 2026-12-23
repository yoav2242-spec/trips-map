# מפת הטיולים שלנו

An installable, offline-first trip map (Hebrew, RTL). No framework and no build tools beyond Python.

- `app.js` screens, map, search. `local.js` storage on the phone, encrypted sync, offline download, backup. `sw.js` offline cache.
- `seed.json` the places that ship with the app. Changes to it reach phones without undoing edits made on them.
- `python3 build.py OUT` prepares the site in `OUT`; publish that folder on the `gh-pages` branch.
- Map data © OpenStreetMap contributors, via OpenFreeMap. Photo sources and licences: `credits.json`.
- Sync stores only end-to-end encrypted text, on the same server as trip-split (its `worker/` folder).
