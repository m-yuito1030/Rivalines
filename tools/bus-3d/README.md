# Bus sprites from 3D models

Renders the 250 bus designs (8 directions each) from small 3D models. Body types, liveries and proportions follow the old pixel-art generator `tools/vehicle-sprites/bus.py` (dumped to `params.json`); per design the nose shape and length, headlight shape (5), windshield layout, window style and surround, livery layout (6), roof colour and equipment, and mirrors change.
View: 2:1 isometric (azimuth 45, elevation 30), light from the upper left, 144x128 cells (2 sheet pixels per game pixel), frames trimmed and packed into one atlas.

    PLAYWRIGHT=<path to playwright> THREE=<path to the three package> node tools/bus-3d/run.cjs /tmp/bus.png /tmp/busDesigns.json 5360

Copy the PNG to `src/client/assets/bus.png`, run `python3 tools/to-webp.py`, and copy the JSON to `src/shared/data/busDesigns.json`. `LIMIT=60` draws only the first 60 designs (for a quick look).
