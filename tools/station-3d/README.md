# Station sheets from 3D models

Renders the platform tiles the game uses (canopy, glass canopy, shelter, footbridge; both platform sides) for the 20 styles x 4 variants, from small procedural 3D models (three.js in headless Chromium).
`styles.json` is the palette list taken from `tools/station-kit/stationkit.py` (`STY`). One tile is 64 model units on a side. View: 2:1 isometric (azimuth 45, elevation 30), light from the upper left, 128x128 cells (2 sheet pixels per game pixel).

    PLAYWRIGHT=<path to playwright> THREE=<path to the three package> node tools/station-3d/run.cjs <variant 0-3> <axis 0-1> /tmp/station<variant>_<axis>.png <port>

Copy the 8 PNGs to `src/client/assets/station{variant}_{axis}.png` and run `python3 tools/to-webp.py`.
Sheet layout: columns = piece * 2 + layer (0 ground, 1 things above), pieces in the order of `kit.pieces` in `src/shared/data/stationKit.json`; rows = style (0-19).
It takes about 20 minutes per sheet without a GPU (run the 4 variants in parallel). Stop a run by its PID, not with `pkill`.
The older pixel-art generator in `tools/station-kit` is no longer used by the game.
