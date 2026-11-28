"""Packs the housing-complex designs into three atlases for the game (src/client/assets/danchi_s.png, danchi.png, danchi_l.png).
Input: the two packs (unzipped): danchi_20_pack (sprites/danchi_NN_{S,M,L}.png) and residential_100_pack
(apartment_out/sprites/apartment_NN_*.png, mansion_out/sprites/mansion_NN_*.png).
Sizes: S = 64 x 116 (a 1x1-tile building), M = 128 x 184 (2x2 tiles), L = 192 x 260 (3x3 tiles). The lawn diamond is as wide as the sprite;
its centre is at (w/2, 93), (w/2, 143) and (w/2, 201) for S, M and L.
Order of the 120 designs: danchi 1-20, apartment 1-50, mansion 1-50. Design number i sits at column i % COLS, row i // COLS.
Usage: python3 build_danchi_atlas.py <danchi pack dir> <residential pack dir> <output dir>
"""
import os,sys
from PIL import Image
SIZES={'S':(64,116,20,'danchi_s.png'),'M':(128,184,10,'danchi.png'),'L':(192,260,8,'danchi_l.png')}
def main(danchi,resi,out):
    for sz,(cw,ch,cols,name) in SIZES.items():
        files=[os.path.join(danchi,'sprites',f'danchi_{i:02d}_{sz}.png') for i in range(1,21)]
        files+=[os.path.join(resi,'apartment_out','sprites',f'apartment_{i:02d}_{sz}.png') for i in range(1,51)]
        files+=[os.path.join(resi,'mansion_out','sprites',f'mansion_{i:02d}_{sz}.png') for i in range(1,51)]
        rows=(len(files)+cols-1)//cols
        atlas=Image.new('RGBA',(cols*cw,rows*ch),(0,0,0,0))
        for i,f in enumerate(files):
            im=Image.open(f).convert('RGBA')
            assert im.size==(cw,ch),(f,im.size)
            atlas.paste(im,((i%cols)*cw,(i//cols)*ch))
        # Only a few thousand distinct colours: keep full colour (no palette reduction), so the designs look exactly as drawn
        atlas.save(os.path.join(out,name),optimize=True)
        print(sz,'designs',len(files),'atlas',atlas.size,os.path.getsize(os.path.join(out,name)),'bytes')
if __name__=='__main__': main(*sys.argv[1:4])
