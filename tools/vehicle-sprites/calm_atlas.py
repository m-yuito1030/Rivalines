"""Pulls an existing sprite atlas toward grey and darkens it a little, the same grade build_train_atlas.py applies to trains
(saturation x0.68, brightness x0.92), then re-quantizes to 255 colours.
Used for bus.webp and aircraft.webp, which have no generator that builds the atlas. Run ONCE per atlas (running it again would grade it twice).
Usage: python3 calm_atlas.py <atlas .webp> [colours, default 255]   (writes a .png next to it; then run tools/to-webp.py, which replaces the .webp)
"""
import sys
from PIL import Image,ImageEnhance
def main(path,colors=255):
    im=Image.open(path).convert('RGBA');r,g,b,a=im.split()
    rgb=ImageEnhance.Brightness(ImageEnhance.Color(Image.merge('RGB',(r,g,b))).enhance(0.68)).enhance(0.92)
    im=Image.merge('RGBA',(*rgb.split(),a))
    q=im.quantize(colors=colors,method=Image.FASTOCTREE,dither=Image.NONE);tr=q.getpixel((0,0))
    out=path[:-5]+'.png';q.save(out,transparency=tr,optimize=True);print(out)
if __name__=='__main__': main(sys.argv[1],int(sys.argv[2]) if len(sys.argv)>2 else 255)
