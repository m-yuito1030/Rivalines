"""Generates the 4 maglev train designs (8-direction sprites, same renderer as train.py).
Usage: python3 maglev.py   -> writes maglev_out/vehicles/maglev_NNN.png (lead car = 2d+1, middle car = 2d+2 for d = 0..3) and an overview image.
Then build_maglev_atlas.py packs them into src/client/assets/maglev.png and src/shared/data/maglevDesigns.json.
"""
import math
from PIL import Image
import train as tr

def T(name,L,W,H,front,rd,doors,win,nose=None): return dict(name=name,L=L,W=W,H=H,front=front,rd=rd,doors=doors,win=win,pan=False,nose=nose,fut=True)
# Body types: a long needle nose, a smooth low roof, few doors
BODIES=[T('長い槍鼻',60,9.0,11.4,'spear',.8,2,'pane',.6),
        T('2階建て槍鼻',54,10.0,15.4,'spear',.7,2,'dd',.46),
        T('広窓の槍鼻',58,9.6,12.4,'spear',.85,2,'pane',.52),
        T('短い槍鼻',46,8.6,11.0,'spear',.85,2,'pane',.34)]
W_=(244,247,252);GLASS=(18,28,54)
# name, body, band 1 (accent line), band 2 (glow), front colour (same as the body: the canopy is a dark decal), band layout, body type
DESIGNS=[
 ('そらなみ',W_,(40,100,200),(90,170,255),W_,0,0),
 ('あまつかぜ',(200,208,220),(40,200,170),(110,255,215),(200,208,220),1,1),
 ('ほしぐも',(240,234,222),(240,120,40),(255,190,90),(240,234,222),0,2),
 ('つらら',(176,190,208),(150,90,230),(200,150,255),(176,190,208),1,3),
]
def liv(a,j):
    d=j//6;_,body,b1,b2,fc,_s,_t=DESIGNS[d];return body,b1,b2,fc
tr.livery=liv
def jof(d): return 6*d+DESIGNS[d][5]
def model(i,k):
    d,c=divmod(i,2);sp=BODIES[DESIGNS[d][6]]
    return tr.render(tr.car(sp,jof(d),0,c==0),k*math.pi/4,96,76,48,46)
def label(i): d,c=divmod(i,2);return f'{d+1:02d}{"H" if c==0 else "M"} {DESIGNS[d][0]}'
if __name__=='__main__':
    rows=[[d+1,DESIGNS[d][0],BODIES[DESIGNS[d][6]]['name']] for d in range(4)]
    tr.export_veh('maglev',8,96,76,model,label,rows,['id','name','body'],__doc__,ov=range(0,8,2),ov_cols=4,rows_per_sheet=4)
