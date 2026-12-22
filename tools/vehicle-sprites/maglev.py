"""Generates the 4 maglev train designs (8-direction sprites, same renderer as train.py).
Usage: python3 maglev.py   -> writes maglev_out/vehicles/maglev_NNN.png (lead car = 2d+1, middle car = 2d+2 for d = 0..3) and an overview image.
Then build_maglev_atlas.py packs them into src/client/assets/maglev.png and src/shared/data/maglevDesigns.json.
"""
import math
from PIL import Image
import train as tr

def T(name,L,W,H,front,rd,doors,win): return dict(name=name,L=L,W=W,H=H,front=front,rd=rd,doors=doors,win=win,pan=False)
# Body types: a long needle nose, a smooth low roof, few doors
BODIES=[T('針鼻',60,9.0,11.4,'needle',.7,2,'band'),T('流線',58,9.2,11.8,'bullet',.65,2,'band'),T('丸鼻',56,9.0,11.6,'needle',.8,2,'big'),T('細身',62,8.6,11.0,'needle',.75,2,'band')]
W_=(246,248,252)
# name, body, band 1, band 2, front colour, band layout (train.py style 0..5), body type
DESIGNS=[
 ('そらなみ',W_,(46,134,193),(150,200,236),W_,0,0),
 ('あまつかぜ',(238,242,248),(29,58,138),(110,140,210),(238,242,248),1,1),
 ('ほしぐも',(241,239,232),(192,57,43),(226,150,130),(241,239,232),2,2),
 ('つらら',(230,237,244),(19,141,117),(120,200,180),(230,237,244),0,3),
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
