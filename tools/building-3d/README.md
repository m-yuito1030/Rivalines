# Town buildings from 3D models

Renders houses (25 kinds x S/M/L) and offices (125 kinds x S/M/L) from small procedural 3D models: facade textures (glass, punched windows, brick, strips, lattice) with a few lit windows, roofs (gable, hip, flat), chimneys, porches, trees, stepped / tapered / round / twin towers, and rooftop crowns (spire, dome, helipad, roof garden, ...). S and M stand on one tile, L on a 2x2 site.
View: 2:1 isometric (azimuth 45, elevation 30), light from the upper left with soft shadows, 2 sheet pixels per game pixel, frames trimmed and packed into one atlas; the table in `buildingDesigns.json` holds [x,y,w,h,anchorX,anchorY] for `house[kind][level-1]` and `office[kind][level-1]`.

    PLAYWRIGHT=<path to playwright> THREE=<path to the three package> node tools/building-3d/run.cjs /tmp/buildings.png /tmp/buildingDesigns.json 5380

Save the PNG as lossy WebP (the lossless one is 13MB): `Image.open(png).save('src/client/assets/buildings.webp', quality=80, method=6, alpha_quality=100)`, and copy the JSON to `src/shared/data/buildingDesigns.json`. `KH=6 KO=14` draws only the first kinds (for a quick look).
The old pixel-art generators (`tools/office2-sprites`, ...) are no longer used for these atlases. Facility sheets (school, town hall, hotel, ...) still use the old sheets.

## Housing-complex blocks

`danchi.html` draws 120 designs for each site size (S = 1x1 tile, M = 2x2, L = 3x3): panel slabs (0-19), apartment blocks (20-69) and condominium towers (70-119) with lawns, parking, playgrounds and trees.

    PAGE=danchi.html PLAYWRIGHT=... THREE=... node tools/building-3d/run.cjs /tmp/danchi.png /tmp/danchiDesigns.json 5390

Save the PNG as lossy WebP to `src/client/assets/danchi.webp` (same call as above) and copy the JSON to `src/shared/data/danchiDesigns.json`. `QUERY='?kd=10'` draws the first 10 designs only.
