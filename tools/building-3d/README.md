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

## Facilities

`facility.html` draws stadium (16 designs, sites 2/3/4), amusement park (16, sites 3/4/5), hotel (30, sites 1/2/3) and hospital (16, sites 1/2/3), each in S/M/L, into one atlas (`facilities.webp`; table `facilityDesigns.json`: `type -> size -> [design] -> [x,y,w,h,anchorX,anchorY]`, the anchor being the centre of the site).

    PAGE=facility.html PLAYWRIGHT=... THREE=... node tools/building-3d/run.cjs /tmp/facilities.png /tmp/facilityDesigns.json 5396

Save as lossy WebP (same call as above). `QUERY='?lim=4&only=stadium'` draws the first 4 designs of one type. The other facility sheets are drawn by `civic`, `sights` and `facility2.html` below.

## School, town hall, department store, mall

`public.html` draws school (20 designs), town hall (100: 10 shapes x 10 colourings), department store (20) and mall (20), each in S / M (one tile) and L (2x2 site), into `civic.webp` (table `civicDesigns.json`, same layout as `facilityDesigns.json`).

    PAGE=public.html PLAYWRIGHT=... THREE=... node tools/building-3d/run.cjs /tmp/civic.png /tmp/civicDesigns.json 5398

Save as lossy WebP (same call as above).

## Sights

`sights.html` draws the 180 sight designs (in the order of `src/shared/data/sights.json`: shrines 10 shapes x 3, temples / towers / hot springs / outlets / casinos 10 shapes x 2 each, landmarks 10 kinds x 5) in S / M (one tile) and L (2x2 site) into `sights.webp` (table `sightDesigns.json`: `[size][design] -> [x,y,w,h,anchorX,anchorY]`).

    PAGE=sights.html PLAYWRIGHT=... THREE=... node tools/building-3d/run.cjs /tmp/sights.png /tmp/sightDesigns.json 5400

Save as lossy WebP (same call as above). `QUERY='?lim=45'` draws every fourth design only. The remaining sized facility kinds (cinema, zoo, ski, beach, arena, convention, business hotel, campus, golf, park, station mall) still use the old pixel art.

## Other sized facilities

`facility2.html` draws park (20 designs), cinema, zoo, ski, beach, arena, convention, business hotel, campus, golf and station mall (16 each) in S / M / L (sites 1 / 2 / 3 tiles) into `facilities2.webp` (table `facilityDesigns2.json`: `{sc, type:{S,M,L}}`, same format as `facilityDesigns.json`).

    PAGE=facility2.html PLAYWRIGHT=... THREE=... node tools/building-3d/run.cjs /tmp/f2.png /tmp/facilityDesigns2.json 5400

Save as lossy WebP (same call as above). `QUERY='?lim=4&only=ski'` draws the first 4 designs of one type.
