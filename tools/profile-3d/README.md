# Profile icons from 3D models

Renders the 40 profile icons (company pictures) from small procedural 3D models: 7 buses, 10 trains, 4 maglev trains, 6 aircraft (including a control tower), 6 stations (including a bus stop) and 7 townscapes.
View: 2:1 isometric (azimuth 45, elevation 30), light from the upper left, transparent background. Each icon is drawn at 256x256 and reduced to a 128x128 cell (64x64 game pixels). The screen puts it over a circle in the company colour.

    PLAYWRIGHT=<path to playwright> THREE=<path to the three package> node tools/profile-3d/run.cjs /tmp/profile-icons.png /tmp/profileIcons.json 5370
    python3 -c "from PIL import Image; Image.open('/tmp/profile-icons.png').save('src/client/assets/profile-icons.webp', 'WEBP', quality=80, alpha_quality=100, method=4)"

Copy the JSON to `src/shared/data/profileIcons.json`. `LIMIT=8` draws only the first 8 icons. A full run takes about 3 minutes without a GPU. Stop a run by its PID, not with `pkill`.
The icon numbers (the order of `ICONS` in `gen.html`) are saved in accounts: never reorder them; add new icons at the end.
`preview.png` shows all 40 over coloured circles.
The game loads the sheet through `src/client/render/profileIcons.ts` (an `import`, so the URL carries a content hash).
Icons fill about 88% of the cell (112 of 128 pixels). Long pictures (trains, aircraft) reach the left and right edges, so clipping them to a circle cuts off the ends a little: draw them over the circle instead of clipping, or accept the cut.
