# Aircraft sprites from 3D models

Renders the 100 aircraft designs (8 directions each) from small 3D models. Types and proportions follow the old pixel-art generator `tools/vehicle-sprites/aircraft.py` (dumped to `params.json`); per design the nose length, cockpit glass, window shape, livery layout (6), engine colour, winglets and tail colour change.
View: 2:1 isometric (azimuth 45, elevation 30), light from the upper left, 256x240 cells (2 sheet pixels per game pixel), frames trimmed and packed into one atlas.

    PLAYWRIGHT=<path to playwright> THREE=<path to the three package> node tools/aircraft-3d/run.cjs /tmp/aircraft.png /tmp/airDesigns.json 5370

Copy the PNG to `src/client/assets/aircraft.png`, run `python3 tools/to-webp.py`, and copy the JSON to `src/shared/data/airDesigns.json`. `LIMIT=30` draws only the first 30 designs. The console prints `clipped` if a frame touches the cell edge.
