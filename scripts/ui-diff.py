#!/usr/bin/env python3
import sys, os
from PIL import Image, ImageChops
def diff(a,b):
    A=Image.open(a).convert('RGB'); B=Image.open(b).convert('RGB')
    if A.size!=B.size:
        print(f'SIZE {os.path.basename(a)} {A.size} vs {B.size}'); return
    D=ImageChops.difference(A,B)
    hist=D.histogram()
    px=A.size[0]*A.size[1]
    # count pixels with any channel diff > 8
    changed=0; total_delta=0
    data=D.getdata()
    for r,g,bl in data:
        if r>8 or g>8 or bl>8:
            changed+=1
        total_delta += (r+g+bl)
    print(f'{os.path.basename(b)}: changed={changed} ({changed/px*100:.3f}%) avgDelta={total_delta/px/3:.2f}')
if __name__=='__main__':
    if len(sys.argv)==3: diff(sys.argv[1],sys.argv[2])
    elif len(sys.argv)==2:
        d=sys.argv[1]
        for f in sorted(os.listdir(d)):
            if f.endswith('.png') and os.path.exists(os.path.join(d,'new-'+f)):
                diff(os.path.join(d,f), os.path.join(d,'new-'+f))
