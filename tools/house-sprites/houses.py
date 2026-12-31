"""Hand-composed house sprites (128x192 cells, same layout as buildings.webp: S/M one tile, L a 2x2 site, foot centre at (64,150)).
Built from tools/station-kit/stationkit.py (walls, pitched roofs, lawn). 25 kinds x S/M/L, each kind with its own footprint, roof and trim.
Blocks are placed on a (u,v) grid: u runs along the right face, v along the left face, (0,0) is the nearest corner.
screen x = cx + u - v, screen y = cy - (u+v)/2. Far blocks are drawn first.
Usage: python3 houses.py [out.png]   (writes a 25-row x 9-column preview sheet: columns are kind-independent S,M,L x 3 kinds per row group)
"""
import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','station-kit'))
import stationkit as k
from stationkit import mul,poly,sbox,lerp,hsh
CX,CY=64,150
WALLS={ # name: style
 'brick':dict(kind='brick',ww=6,wh=8,bot=(160,86,68),top=(168,94,72),win=(150,176,196)),
 'brown':dict(kind='brick',ww=6,wh=8,bot=(134,92,74),top=(142,100,80),win=(150,176,196)),
 'cream':dict(kind='plaster',ww=6,wh=8,bot=(214,204,178),top=(222,212,186),win=(150,176,196)),
 'white':dict(kind='plaster',ww=6,wh=8,bot=(222,220,212),top=(230,228,220),win=(140,166,190)),
 'ochre':dict(kind='plaster',ww=5,wh=7,bot=(190,162,106),top=(198,170,112),win=(140,168,188)),
 'sage':dict(kind='plaster',ww=5,wh=7,bot=(150,168,138),top=(158,176,146),win=(140,168,188)),
 'blue':dict(kind='plaster',ww=5,wh=7,bot=(138,158,176),top=(146,166,184),win=(236,232,214)),
 'stone':dict(kind='concrete',ww=6,wh=8,bot=(170,166,156),top=(178,174,164),win=(120,140,160)),
}
ROOFS={'slate':(78,84,100),'terra':(160,92,66),'brown':(112,78,62),'green':(86,120,88),'grey':(116,118,124),'black':(58,60,68)}
def lawn(hw):
    k.ground(CY,hw,k.g_lawn)
def tree(x,y,r,col=(62,108,52)):
    k.d.rectangle([x-1,y-r//2-1,x,y],fill=(*(84,60,40),255))
    for dx,dy,rr,m in((0,-r,r,1.0),(-r//2,-r//2,r*.7,.85),(r//2,-r+2,r*.7,1.1)):
        k.d.ellipse([x+dx-rr,y+dy-rr,x+dx+rr,y+dy+rr],fill=(*mul(col,m),255),outline=(*mul(col,.6),255))
def hedge(x0,y0,x1,y1,n=6):
    for i in range(n):
        t=i/max(1,n-1);x=x0+(x1-x0)*t;y=y0+(y1-y0)*t
        k.d.ellipse([x-2,y-4,x+2,y],fill=(*(58,100,48),255),outline=(*(40,72,36),255))

def P(u,v,z): return (CX+OFX+u-v,CY+OFY-(u+v)/2-z)
def shade(c,side): return mul(c,{'l':1.0,'r':0.7}[side])
def wallpix(i,vv,n,h,side,wall,seed,wins,door,shut):
    """colour of wall pixel (i along the face, vv up from the ground) for a face of length n and height h"""
    st=WALLS[wall];kind=st['kind'];base=lerp(st['bot'],st['top'],vv/max(1,h-1))
    c=base
    if kind=='brick':
        if vv%3==2: c=lerp(base,(214,202,186),.38)
        elif (i+(vv//3)*3)%6==0: c=lerp(base,(214,202,186),.3)
        elif hsh(i,vv,seed)<120: c=mul(base,.92)
    elif kind=='plaster' and st['ww']==5:   # clapboard
        c=mul(base,.86) if vv%2==0 else mul(base,1.04)
    elif kind=='plaster': c=mul(base,.96) if hsh(i,vv,seed)<150 else base
    else:                                   # stone blocks
        c=mul(base,.88) if (vv%4==3 or (i+(vv//4)*5)%8==0) else (mul(base,1.05) if hsh(i,vv,seed)<200 else base)
    if vv<2: c=(120,116,108) if vv==1 else (96,92,86)          # foundation
    if vv>=h-1: c=mul(c,.6)                                  # shadow under the eave
    elif vv==h-2: c=mul(c,.82)
    return c
def face(side,x0,y0,n,h,wall,seed,wins,door,shut):
    """draw one wall face. (x0,y0) is its ground corner; left faces run to the left, right faces to the right."""
    st=WALLS[wall];ns=1 if h<=13 else 2;sh=(h-2)//ns
    # windows
    pitch=9;m=3;avail=max(0,n-2*m);cnt=max(0,min(wins,(avail+3)//pitch)) if wins else 0
    wx=[]
    if cnt:
        tot=cnt*4+(cnt-1)*(pitch-4);st0=m+(avail-tot)//2
        wx=[st0+j*pitch for j in range(cnt)]
    dr=door if (door and side=='r') else None
    for i in range(n):
        x=x0-1-i if side=='l' else x0+i;yb=y0-(i+1)//2
        for vv in range(h):
            c=wallpix(i,vv,n,h,side,wall,seed,wins,door,shut)
            # windows
            for sr in range(ns):
                vb=sr*sh+3 if sr==0 else sr*sh+2;wh=min(6,sh-5) if sh>=8 else 3
                if dr and sr==0 and dr[0]-1<=i<dr[1]+1: continue
                for w0 in wx:
                    if w0<=i<w0+4 and vb<=vv<vb+wh:
                        fx=i-w0;fy=vv-vb;glass=(60,84,112) if side=='l' else (42,60,84)
                        if fx==0 or fx==3 or fy==0 or fy==wh-1: c=(232,228,214) if side=='l' else (166,162,150)
                        elif fx==1 and fy==wh-2: c=(150,176,200)
                        elif (wh>=5 and fy==wh//2): c=(232,228,214) if side=='l' else (166,162,150)
                        else: c=glass
                    elif w0<=i<w0+4 and vv==vb-1: c=(150,146,136) if side=='l' else (104,100,94)   # sill
                    elif shut and (i==w0-1 or i==w0+4) and vb<=vv<vb+wh: c=shut if side=='l' else mul(shut,.7)
            if dr and dr[0]<=i<dr[1]:
                dh=min(sh-1,9)
                if vv<dh:
                    c=(88,60,44) if side=='r' else (110,76,56)
                    if i==dr[0] or i==dr[1]-1 or vv==dh-1: c=(226,222,208) if side=='r' else (160,156,146)
                    elif vv==dh-3 and i==dr[0]+1: c=(150,176,200)
                    elif vv==3 and i==dr[1]-2: c=(214,190,80)   # door handle
                elif vv==dh: c=(196,192,180)
            if dr and dr[0]-1<=i<dr[1]+1 and vv<1: c=(176,172,162)   # step
            if i==0 and side=='l': c=mul(c,.62)               # corner
            if i==n-1: c=mul(c,.6)
            if side=='r': c=shade(c,'r')
            k.put(x,yb-vv,c)
def slope(a,b,c_,d_,col,rows,edge=True):
    """a,b: eave edge points; c_,d_: ridge edge points (screen coords). Draws the quad with shingle rows parallel to the eave."""
    poly([a,b,c_,d_],col,mul(col,.6))
    for j in range(1,rows):
        t=j/rows;line(L2(a,d_,t),L2(b,c_,t),mul(col,.84))
    if edge: line(a,b,mul(col,.5))
def L2(a,b,t): return (a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t)
line=k.line
def block(u0,v0,R,L,h,wall,roof,typ,rh,seed,door=None,chim=None,flat=False,wins=None,shut=None):
    ox,oy=P(u0,v0,0)
    k_wins=wins if wins is not None else 9
    face('l',ox,oy,L,h,wall,seed,k_wins,None,shut)
    face('r',ox,oy,R,h,wall,seed+1,k_wins,door,shut)
    rc=ROOFS[roof];e=2;z=h;lc=mul(rc,1.06);dc=mul(rc,.74)
    if flat or typ=='flat':
        top=[P(u0,v0,h),P(u0+R,v0,h),P(u0+R,v0+L,h),P(u0,v0+L,h)]
        poly(top,mul(ROOFS['grey'],1.0),mul(ROOFS['grey'],.55))
        a=[P(u0+1,v0+1,h),P(u0+R-1,v0+1,h),P(u0+R-1,v0+L-1,h),P(u0+1,v0+L-1,h)];poly(a,mul(ROOFS['grey'],.86),mul(ROOFS['grey'],.7))
        for pts in((P(u0,v0,h),P(u0+R,v0,h)),(P(u0,v0,h),P(u0,v0+L,h))): line(pts[0],pts[1],(210,206,196))
        return
    if typ=='gU':   # ridge along u: visible slope toward -v, gable end over the left face (u=u0)
        mid=v0+L/2
        poly([P(u0,v0,h),P(u0,v0+L,h),P(u0,mid,h+rh)],mul(WALLS[wall]['bot'],1.0),mul(WALLS[wall]['bot'],.6))
        slope(P(u0-e,v0-e,h-1),P(u0+R+e,v0-e,h-1),P(u0+R+e,mid,h+rh),P(u0-e,mid,h+rh),dc,max(3,rh//2+1))
        line(P(u0-e,mid,h+rh),P(u0+R+e,mid,h+rh),mul(rc,1.2))
        line(P(u0-e,v0-e,h-1),P(u0-e,mid,h+rh),mul(rc,.5));line(P(u0-e,v0+L+e,h-1),P(u0-e,mid,h+rh),mul(rc,1.1))
    elif typ=='gV':  # ridge along v: visible slope toward -u, gable end over the right face (v=v0)
        mid=u0+R/2
        poly([P(u0,v0,h),P(u0+R,v0,h),P(mid,v0,h+rh)],shade(WALLS[wall]['bot'],'r'),mul(WALLS[wall]['bot'],.45))
        slope(P(u0-e,v0-e,h-1),P(u0-e,v0+L+e,h-1),P(mid,v0+L+e,h+rh),P(mid,v0-e,h+rh),lc,max(3,rh//2+1))
        line(P(mid,v0-e,h+rh),P(mid,v0+L+e,h+rh),mul(rc,1.2))
        line(P(u0-e,v0-e,h-1),P(mid,v0-e,h+rh),mul(rc,.5))
    else:           # hip
        d=min(R,L)/2
        slope(P(u0-e,v0-e,h-1),P(u0+R+e,v0-e,h-1),P(u0+R-d,v0+d,h+rh),P(u0+d,v0+d,h+rh),dc,max(3,rh//2+1))
        poly([P(u0-e,v0-e,h-1),P(u0-e,v0+L+e,h-1),P(u0+d,v0+L-d,h+rh),P(u0+d,v0+d,h+rh)],lc,mul(lc,.6))
        for j in range(1,max(3,rh//2+1)):
            t=j/max(3,rh//2+1);line(L2(P(u0-e,v0-e,h-1),P(u0+d,v0+d,h+rh),t),L2(P(u0-e,v0+L+e,h-1),P(u0+d,v0+L-d,h+rh),t),mul(lc,.86))
        line(P(u0+d,v0+d,h+rh),P(u0+R-d,v0+d,h+rh),mul(rc,1.2))
    if chim:
        cu,cv=chim;bx,by=P(u0+cu,v0+cv,h+rh*.55)
        k.sbox(bx,by,3,3,6,(136,92,76));poly([(bx-3,by-6.5),(bx,by-8),(bx+3,by-6.5),(bx,by-5)],(70,62,60))
def porch(u0,v0,roof):
    x,y=P(u0,v0,0)
    poly([(x+1,y-11),(x+8,y-14.5),(x+8,y-17),(x+1,y-13.5)],mul(ROOFS[roof],1.15))
    line((x+1,y-11),(x+1,y-1),(226,222,208));line((x+8,y-14),(x+8,y-4),(160,156,146))

def house(kind,size):
    global OFX,OFY
    k.new(128,192);hw={'S':30,'M':30,'L':62}[size];lawn(hw)
    kd=KINDS[kind];wall,roof,shape,typ,seed=kd['wall'],kd['roof'],kd['shape'],kd['typ'],kd['seed']
    w2=kd.get('wall2',wall)
    OFX=OFY=0
    if size=='S':
        h=kd['hs'];R,L=kd['rs']
        OFX,OFY=-(R-L)//2,(R+L)//4-4
        if shape in('L','T','garage'):
            wr,wl=R//2+2,L//2+4
            block(0,0,wr,wl,h-1,w2,roof,'gV' if typ!='flat' else typ,6,seed+1,flat=typ=='flat')
            block(0,wl,R,L,h,wall,roof,typ,kd['rh'],seed,door=(3,6,7),chim=(R*.7,L*.4) if kd.get('chim') else None,flat=typ=='flat')
        else:
            block(0,0,R,L,h,wall,roof,typ,kd['rh'],seed,door=(R//2-1,R//2+2,7),chim=(R*.7,L*.4) if kd.get('chim') else None,flat=typ=='flat')
        tree(CX-22,CY+2,5);hedge(CX-12,CY+9,CX+8,CY+13,5)
        if kd.get('porch'): porch(0,0,roof)
    elif size=='M':
        h=kd['hm'];R,L=kd['rm']
        OFX,OFY=-(R-L)//2,(R+L)//4-6
        if shape=='L':
            wl=L//2+4;wr=R//2
            block(0,wl-4,R,L,h,wall,roof,typ,kd['rh']+1,seed,door=(R-8,R-5,9),chim=(R*.3,L*.4) if kd.get('chim') else None,flat=typ=='flat')
            block(0,0,wr,wl,h-3,w2,roof,'gV' if typ=='gU' else 'gU',kd['rh'],seed+3,flat=typ=='flat')
        elif shape=='T':
            block(0,0,R,L,h,wall,roof,typ,kd['rh']+1,seed,door=(R//2+1,R//2+4,9),chim=(R*.25,L*.5) if kd.get('chim') else None,flat=typ=='flat')
            block(R//2-4,L-2,9,10,h-2,w2,roof,'gV' if typ=='gU' else 'gU',kd['rh'],seed+3,flat=typ=='flat')
        elif shape=='garage':
            block(0,0,R*2//3,L,h,wall,roof,typ,kd['rh']+1,seed,door=(R//3-1,R//3+2,9),chim=(R*.2,L*.4) if kd.get('chim') else None,flat=typ=='flat')
            block(R*2//3,0,R//3+3,L-4,h-8,w2,roof,'gV',6,seed+3,flat=typ=='flat')
        else:
            block(0,0,R,L,h,wall,roof,typ,kd['rh']+1,seed,door=(R//2-1,R//2+2,9),chim=(R*.7,L*.4) if kd.get('chim') else None,flat=typ=='flat')
        tree(CX-24,CY,6);tree(CX+24,CY+3,5);hedge(CX-18,CY+7,CX+4,CY+13,6)
        if kd.get('porch') and shape!='garage': porch(0,0,roof)
    else:
        h=kd['hl'];R,L=kd['rl']
        OFX,OFY=-(R-L)//2+4,(R+L)//4-12
        wl=L//2+6;wr=R*2//3
        if shape in('L','garage'):
            block(0,wl-4,R,L,h,wall,roof,typ,kd['rh']+2,seed,door=(R-12,R-8,11),chim=(R*.25,L*.4) if kd.get('chim') else None,flat=typ=='flat')
            block(0,0,wr,wl,h-4,w2,roof,'gV' if typ=='gU' else 'gU',kd['rh']+1,seed+3,flat=typ=='flat')
            if shape=='garage': block(R-2,wl,18,16,h-12,w2,roof,'gV',6,seed+5,flat=typ=='flat')
        elif shape=='T':
            block(0,0,R,L,h,wall,roof,typ,kd['rh']+2,seed,door=(R//2+2,R//2+6,11),chim=(R*.25,L*.5) if kd.get('chim') else None,flat=typ=='flat')
            block(R//2-6,L-3,14,wl,h-3,w2,roof,'gV' if typ=='gU' else 'gU',kd['rh']+1,seed+3,flat=typ=='flat')
        else:
            block(0,0,R,L,h,wall,roof,typ,kd['rh']+2,seed,door=(R//2-1,R//2+3,11),chim=(R*.7,L*.4) if kd.get('chim') else None,flat=typ=='flat')
            block(R-6,L-4,16,14,h-9,w2,roof,'gU',7,seed+3,flat=typ=='flat')
        tree(CX-44,CY+6,7);tree(CX+44,CY+10,6);tree(CX-30,CY+22,5);hedge(CX-34,CY+20,CX-6,CY+34,8)
    return k.im.copy()
def _mk():
    shapes=['bar','L','T','garage','bar']
    walls=['brick','cream','ochre','sage','blue','white','brown','stone']
    roofs=['slate','terra','brown','green','grey','black']
    typs=['gU','gV','hip','gU','gV','hip','flat']
    K=[]
    for i in range(25):
        sh=shapes[(i*3+i//5)%5];typ=typs[(i*5+i//7)%7];wall=walls[(i*3+1)%8];roof=roofs[(i*5+i//3)%6]
        if typ=='flat' and sh=='bar': typ='hip'
        K.append(dict(wall=wall,wall2=walls[(i*3+4)%8] if i%3 else wall,roof=roof,shape=sh,typ=typ,seed=i*7+1,chim=i%2==0 and typ!='flat',porch=i%3!=1,
          hs=9+i%2,rs=(15+i%4*2,12+(i*3)%3*2),rh=4+i%3,hm=15+i%2*2,rm=(24+i%4*3,17+(i*3)%3*2),hl=17+i%3,rl=(38+i%4*3,26+(i*3)%3*2)))
    return K
KINDS=_mk()
if __name__=='__main__':
    from PIL import Image
    out=sys.argv[1] if len(sys.argv)>1 else 'proto.png'
    sheet=Image.new('RGBA',(128*15,192*5),(0,0,0,0))
    for i in range(25):
        for j,sz in enumerate('SML'): sheet.alpha_composite(house(i,sz),((i%5)*3*128+j*128,(i//5)*192))
    sheet.save(out)
