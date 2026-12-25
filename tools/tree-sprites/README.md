# Tree sheet generator

Renders `src/client/assets/trees.webp` and `src/shared/data/treeCells.json` from small procedural 3D models (three.js in headless Chromium).
View: 2:1 isometric (azimuth 45°, elevation 30°), light from the upper left. The sheet has 10 kinds x [6 summer stages + 6 winter stages], 2 sheet pixels per game pixel.

    npm i three --prefix /tmp/three            # any folder with the three package
    PLAYWRIGHT=<path to playwright> THREE=/tmp/three/node_modules/three node tools/tree-sprites/run.cjs /tmp/trees.png /tmp/trees.json

Then copy the PNG to `src/client/assets/trees.png`, run `python3 tools/to-webp.py`, and write `treeCells.json` from the cell list (summer columns 0-5 only, as `cells[row][col] = [x, y, w, h]`, plus `scale` and `width`).
The renderer is slow without a GPU (a few minutes). Do not use `pkill`; stop it by its PID.
