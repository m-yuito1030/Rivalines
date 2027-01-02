# Transit parts from 3D models (R-26 second half, R-29)

`gen.html` renders the bus stops (each form the player can pick, and the small stop of a road without a form), the subway entrances (4 ways), the signals (8 ways, with the lit red and green lamps apart), the level crossing gates (each side, bars from up to down in 5 steps, and the lit warning lamps), the people waiting (12 kinds x 2 ways), the depot sheds (the inside, the walls and the roof apart), the box depots, and the vehicle centre's office and buffer stops.
Parts the game colours (stop roofs and sign bands in the company colour, entrance canopies, depot roofs, orange when selected) are drawn white on a frame of their own named `<name>.roof`, drawn with the body in the depth buffer so they lay over it in the right front/back order.
View and light are the same as `tools/building-3d`: 2:1 isometric, light from the upper left, 2 sheet pixels per game pixel.

    PAGE=../transit-3d/gen.html PLAYWRIGHT=<path to playwright> THREE=<path to the three package> node tools/building-3d/run.cjs /tmp/transit.png /tmp/transitKit.json 5481
    python3 -c "from PIL import Image; Image.open('/tmp/transit.png').save('src/client/assets/transit.webp', 'WEBP', quality=80, alpha_quality=100, method=6)"

Copy the JSON to `src/shared/data/transitKit.json`. `QUERY='?only=stop'` (or `ent`, `sig`, `xing`, `ppl`, `shed`, `dep`) draws one group only. A full run takes about a minute without a GPU. Stop a run by its PID, not with `pkill`.
`python3 tools/transit-3d/preview.py /tmp/transit.png /tmp/transitKit.json /tmp/preview.png [prefix] [tint hex]` lays every frame out with its white part tinted and its lit lamp.

The frame names are listed in `src/client/render/transitSprites.ts`; the bus stop forms follow `stopLayout` in `src/shared/sim/network/stopForm.ts`, so a change there needs a new render.
