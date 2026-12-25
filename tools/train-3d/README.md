# Rail car sprites from 3D models

Renders the lead car and the middle car (8 directions) of every rail design in `src/shared/data/trainDesigns.json` (and the 30 subway designs in `subwayDesigns.json`) from small 3D models.
The body types (`params.json`: proportions, doors, windows) and the livery rules come from `tools/vehicle-sprites/train.py` / `subway.py`; per design the nose length, headlight shape, window rows, band layout, roof colour and equipment, pantograph type and corrugation also change.
View: 2:1 isometric (azimuth 45, elevation 30), light from the upper left, 88x72 cells (2 sheet pixels per game pixel), frames trimmed and packed into one atlas.

    PLAYWRIGHT=<path to playwright> THREE=<path to the three package> node tools/train-3d/run.cjs rail /tmp/train.png /tmp/trainDesigns.json 5350
    PLAYWRIGHT=... THREE=... node tools/train-3d/run.cjs subway /tmp/subway.png /tmp/subwayDesigns.json 5351

Copy the PNGs to `src/client/assets/` (`train.png`, `subway.png`), run `python3 tools/to-webp.py`, and copy the JSON files to `src/shared/data/`. `LIMIT=40` draws only the first 40 designs (for a quick look).
The older pixel-art generators in `tools/vehicle-sprites` (train.py, subway.py) are no longer used for these two atlases (buses and aircraft still use them).
