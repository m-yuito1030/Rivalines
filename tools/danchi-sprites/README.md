# 団地(大きな集合住宅)の絵

(旧)今の団地の絵は `tools/building-3d`(danchi.html)で作った 1 枚の `danchi.webp` です。以下は古いピクセルアートの作り方です。

`src/client/assets/danchi_s.png` / `danchi.png` / `danchi_l.png` は、団地の区画に建つ建物の絵を、小(1x1タイル)・中(2x2)・大(3x3)の3つの大きさごとに1枚にまとめたものです。それぞれ 120 種。

- 元の絵: `danchi_20_pack`(団地 20 種)と `residential_100_pack`(`apartment_out` 50 種・`mansion_out` 50 種)の、S(64x116)・M(128x184)・L(192x260)の3サイズすべて。
- 並び順: 団地 1〜20、アパート 1〜50、マンション 1〜50。デザイン番号 i は、S は 20 枚、M は 10 枚、L は 8 枚ずつ右へ並べた、i % 列数・i / 列数 行目。
- 作り直し: 2つのパックを解凍して `python3 build_danchi_atlas.py <団地のフォルダ> <residential のフォルダ> ../../src/client/assets`(Pillow が必要)。
- ゲームでの使われ方: 団地の区画の建物には、建物の絵の番号(variant)に、大きさごとの印(S=29・M=31・L=30)が付く。描くときに、タイルごとの乱数で 120 種から1つを選ぶ(`src/client/render/buildingSprites.ts` の `danchiDesignOf`)。

