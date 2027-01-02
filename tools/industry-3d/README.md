# Industry sites from 3D models (R-08)

`gen.html` renders the 100 industry designs (iron mine 20 and steel mill 20 after `docs/INDUSTRY_DESIGNS.md`, factory 10, farm / fishing port / food plant / forest / sawmill 10 each) on their sites (mine and port 2x2, mill 4x4, the rest 3x3), with a gravel, dirt, concrete or asphalt ground so they do not look like town blocks.
Each design has a base picture and three overlays with the equipment its investment stages 1..3 add (at the left, right and back corners of the site). An overlay is drawn with the base and the lower stages in the depth buffer only, so laid over them it gives the right front/back order. One "work" part per site size (a fence, materials and a small crane at the front corner) is laid over a site while an investment is being built.
View and light are the same as `tools/building-3d`: 2:1 isometric, light from the upper left, 2 sheet pixels per game pixel, anchors at the centre of the site.

    PAGE=../industry-3d/gen.html PLAYWRIGHT=<path to playwright> THREE=<path to the three package> node tools/building-3d/run.cjs /tmp/industries.png /tmp/industryDesigns.json 5471
    python3 -c "from PIL import Image; Image.open('/tmp/industries.png').save('src/client/assets/industries.webp', 'WEBP', quality=80, alpha_quality=100, method=6)"

Copy the JSON to `src/shared/data/industryDesigns.json`. `QUERY='?lim=2'` draws the first 2 designs of each kind, `QUERY='?only=mill'` one kind only. A full run takes about 10 minutes without a GPU. Stop a run by its PID, not with `pkill`.
`python3 tools/industry-3d/preview.py /tmp/industries.png /tmp/industryDesigns.json /tmp/preview.png [kind]` lays every design out at stages 0..3 and with the work part.

The game picks the design from the industry id and the world seed (`industryDesign` in `src/client/render/industrySprites.ts`), so changing the order or the number of designs of a kind changes the picture of the industries already on the map.
