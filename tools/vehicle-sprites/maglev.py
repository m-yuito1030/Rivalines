"""Generates the 4 maglev train designs (8-direction sprites, same renderer as train.py).
Usage: python3 maglev.py   -> writes maglev_out/vehicles/maglev_NNN.png (lead car = 2d+1, middle car = 2d+2 for d = 0..3) and an overview image.
Then build_maglev_atlas.py packs them into src/client/assets/maglev.png and src/shared/data/maglevDesigns.json.
"""
import math
from PIL import Image
import train as tr

def T(name,L,W,H,front,rd,doors,win,nose=None): return dict(name=name,L=L,W=W,H=H,front=front,rd=rd,doors=doors,win=win,pan=False,nose=nose,fut=True)
# Body types: a long needle nose, a smooth low roof, few doors
BODIES=[T('針鼻',60,9.0,11.4,'needle',.7,2,'band',.52),
        T('丸鼻の2階建て',54,10.0,15.4,'bullet',.55,2,'dd',.3),
        T('広い大窓',58,9.6,12.8,'needle',.85,2,'big',.4),
        T('小型のずんぐり',44,8.4,10.8,'round',.9,2,'pair',.14)]
W_=(246,248,252);GLASS=(18,28,54)
# name, body, band 1 (accent), band 2 (glow), front colour, band layout (train.py style 0..5), body type
DESIGNS=[
 ('そらなみ',W_,(60,150,220),(80,235,255),GLASS,0,0),
 ('あまつかぜ',(36,38,48),(200,70,230),(255,90,220),GLASS,1,1),
 ('ほしぐも',(240,232,214),(255,170,40),(255,200,70),GLASS,3,2),
 ('つらら',(188,200,214),(40,200,120),(110,255,170),GLASS,4,3),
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
