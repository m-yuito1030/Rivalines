# Ground parts from 3D models (prototype, R-28)

`gen.html` renders the ground kit (`?kit=ground`: road parts in three layers, lamps, road slopes, ground textures 5 kinds x 4, cliff walls) and the track kit (`?kit=track`: ballast bed, sleepers and rails for 8 directions, rail slopes). Same view and light as `tools/building-3d`, 2 sheet pixels per game pixel, anchors at the tile centre.

    PAGE=../ground-3d/gen.html QUERY='?kit=ground' PLAYWRIGHT=<path to playwright> THREE=<path to the three package> node tools/building-3d/run.cjs /tmp/ground.png /tmp/groundKit.json 5461
    PAGE=../ground-3d/gen.html QUERY='?kit=track'  PLAYWRIGHT=... THREE=... node tools/building-3d/run.cjs /tmp/track.png /tmp/trackKit.json 5461

Save the PNGs as lossy WebP (`Image.open(png).save('src/client/assets/ground.webp', quality=85, method=6, alpha_quality=100)`, the same for `track.webp`) and copy the JSON files to `src/shared/data/`. Each kit takes a few minutes without a GPU.

The game uses the kit only with `?ground3d=1` (3D paving) or `?ground3d=2` (3D paving with the old asphalt grain over it).

## Measuring

`bench.html` opens a copy of a world (never the live one) and measures the chunk drawing at three places (the biggest town, a town by the sea, the highest town): the time to fill the screen, the long frames while panning, and the time to draw one chunk.

    SAV=/tmp/world.sav npx vite --config tools/ground-3d/vite.config.ts --host 127.0.0.1 --port 5311
    PLAYWRIGHT=... node tools/ground-3d/measure.cjs              # JSON lines: PC (resolution 2) and phone size (resolution 1.5, lowMem), old / 3D / 3D + grain
    SHOTS=/tmp/shots PLAYWRIGHT=... node tools/ground-3d/measure.cjs   # screenshots of the three places
