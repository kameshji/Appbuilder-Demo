import cv2, numpy as np, json, sys
from PIL import Image
src = r"C:/Users/Kameshji/AppData/Local/Temp/claude/6fa663058c2927a1/8a8a47cf-ce6b-478d-9256-24d09e94fdbe/images/7.webp"
im = np.array(Image.open(src).convert('RGB')).astype(np.int32)
r,g,b = im[...,0], im[...,1], im[...,2]
mask = ((255 - np.minimum(np.minimum(r,g),b)) > 90) & (b - g > 40)
mask = mask.astype(np.uint8) * 255
mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((5,5),np.uint8)); mask = cv2.resize(mask, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC); mask = cv2.GaussianBlur(mask, (0,0), 9); mask = ((mask > 127) * 255).astype(np.uint8)
cs, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
cs = sorted([c for c in cs if cv2.contourArea(c) > 45000], key=lambda c: cv2.boundingRect(c)[1])
print('shapes', len(cs), [int(cv2.contourArea(c)) for c in cs], file=sys.stderr)
# colours: lightest and darkest of the mark
px = im[cv2.resize(mask, (im.shape[1], im.shape[0])) > 0]
lum = px.sum(1)
light = px[lum > np.percentile(lum, 95)].mean(0).astype(int)
dark = px[lum < np.percentile(lum, 5)].mean(0).astype(int)
hexc = lambda c: '#%02X%02X%02X' % tuple(c)
print('light', hexc(light), 'dark', hexc(dark), file=sys.stderr)
allpts = np.vstack([c[:,0,:] for c in cs])
x0, y0 = allpts.min(0); x1, y1 = allpts.max(0)
size = max(x1-x0, y1-y0)
pad = size * 0.0
def smooth(p, k=40):
    n = len(p); out = np.zeros_like(p, dtype=float)
    ker = np.exp(-np.linspace(-2,2,2*k+1)**2); ker /= ker.sum()
    for d in range(2):
        ext = np.concatenate([p[-k:,d], p[:,d], p[:k,d]]).astype(float)
        out[:,d] = np.convolve(ext, ker, mode='valid')
    return out
paths = []
for c in cs:
    p = smooth(c[:,0,:])
    # keep detail where it bends: Douglas-Peucker on the smoothed outline
    ap = cv2.approxPolyDP(p.astype(np.float32).reshape(-1,1,2), 2.5, True)[:,0,:]
    pts = (ap - [x0 - pad, y0 - pad]) / (size + 2*pad) * 100
    # Catmull-Rom through the points -> cubic Beziers
    n = len(pts); d = 'M%.2f %.2f' % tuple(pts[0])
    for i in range(n):
        p0, p1, p2, p3 = pts[i-1], pts[i], pts[(i+1)%n], pts[(i+2)%n]
        c1 = p1 + (p2 - p0) / 6; c2 = p2 - (p3 - p1) / 6
        d += 'C%.2f %.2f %.2f %.2f %.2f %.2f' % (c1[0], c1[1], c2[0], c2[1], p2[0], p2[1])
    paths.append(d + 'Z')
w = (x1-x0)/size*100; h = (y1-y0)/size*100
json.dump({'paths': paths, 'light': hexc(light), 'dark': hexc(dark), 'w': w, 'h': h}, open(sys.argv[1], 'w'))
print('w', round(w,1), 'h', round(h,1), 'points', [p.count('C') for p in paths], file=sys.stderr)
