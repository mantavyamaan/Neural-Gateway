/* ============================================================
   ONE CLOCK
   Everything that moves, moves in the same step: first the page, then the
   words, then the 3D. With a mouse or a trackpad the page glides:
   a turn of the wheel moves a target, and the page sets off after it at once
   and lands gently, the same as on the portfolio. Touch screens and reduced
   motion scroll the normal way, and so does a computer that is too busy to glide.
   ============================================================ */
const Flow=(()=>{
const still=matchMedia("(prefers-reduced-motion: reduce)").matches, clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
/* y: where the page is. speed: px a second, down is positive. move: 0 at rest, near 1 in any real scroll */
const flow={y:scrollY,speed:0,move:0,still}, parts=[], limit=()=>Math.max(0,document.documentElement.scrollHeight-innerHeight);
let glides=!still&&matchMedia("(hover: hover) and (pointer: fine)").matches;

/* ─── THE GLIDE ────────────────────────────────────────────── */
let to=scrollY, at=scrollY, pace=0, quick=0.028, tail=0.1, on=false, set=scrollY, trip=null;
const put=y=>{ scrollTo({top:y,behavior:"instant"}); set=scrollY; };
/* it always starts from where the page is now, whoever brought it there: the scroll bar, a reload, the back button */
const begin=()=>{ if(!on){ on=true; at=to=set=scrollY; pace=0; } }, halt=()=>{ on=false; trip=null; };
/* q: how soon the page answers. t: how long it takes to come to rest. Both in seconds */
function push(by,q,t){ trip=null; begin(); to=clamp(to+by,0,limit()); quick=q; tail=t; }
/* a long way, as to another part of the page: a slow start, a fast middle, a soft landing */
function travel(y){
  y=clamp(y,0,limit()); if(!glides){ scrollTo({top:y,behavior:still?"instant":"smooth"}); return; }
  begin(); trip={from:at,to:y,t:0,long:clamp(0.45+Math.sqrt(Math.abs(y-at))/55,0.6,2.2)}; to=y;
}
/* where an element has to go, with the room it asks for above it */
const place=x=>x.getBoundingClientRect().top+scrollY-(parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)||0)-(parseFloat(getComputedStyle(x).scrollMarginTop)||0);
function glide(dt){
  if(!on) return;
  if(Math.abs(scrollY-set)>2){ halt(); return; }   /* the scroll bar, a find or a tab key took over */
  if(trip){
    trip.t=Math.min(1,trip.t+dt/trip.long); const t=trip.t, k=t*t*t*(t*(6*t-15)+10);
    at=trip.from+(trip.to-trip.from)*k; if(t===1){ trip=null; on=false; pace=0; }
  } else {
    /* two decays, a quick one that sets off and a slow one that lands, solved exactly, so that it is the same at any frame rate */
    const a=1/quick, b=1/tail, d=at-to, n=(pace+a*d)/(a-b), m=d-n, ea=Math.exp(-a*dt), eb=Math.exp(-b*dt);
    at=to+m*ea+n*eb; pace=-a*m*ea-b*n*eb; if(Math.abs(at-to)<0.3&&Math.abs(pace)<6){ at=to; on=false; }
  }
  put(at);
}
if(glides){
  /* A wheel comes in single steps and needs a long tail. A trackpad sends a stream that is smooth already, and should move
     the page as if it lay under your fingers. One gesture is one or the other from start to end. */
  let wheeled=0, steps=true, beat=0.016;
  const inner=(x,dy)=>{ for(;x&&x!==document.body&&x!==document.documentElement;x=x.parentElement) if(x.scrollHeight>x.clientHeight+1&&/auto|scroll/.test(getComputedStyle(x).overflowY)&&(dy>0?x.scrollTop+x.clientHeight<x.scrollHeight-1:x.scrollTop>0)) return true; return false; };
  addEventListener("wheel",e=>{
    if(!glides||e.defaultPrevented||e.ctrlKey||e.metaKey||e.shiftKey||!e.deltaY||Math.abs(e.deltaX)>Math.abs(e.deltaY)||inner(e.target,e.deltaY)) return;
    e.preventDefault(); const by=e.deltaY*(e.deltaMode===1?36:e.deltaMode===2?innerHeight*0.85:1);
    const gap=(e.timeStamp-wheeled)/1000, ticks=Math.abs(e.wheelDeltaY||0), step=e.deltaMode>0||(ticks>=120&&ticks%120===0); wheeled=e.timeStamp;
    if(gap>0.32){ steps=step; beat=step?0.06:0.016; } else { if(!step) steps=false; beat+=(clamp(gap,0.004,0.14)-beat)*0.35; }
    /* the slower the steps come, the longer the tail, so that one runs into the next without a pulse */
    if(steps) push(by,gap>0.32?0.035:0.05,clamp(beat*1.5,0.095,0.17)); else push(by,0.014,clamp(beat*1.6,0.036,0.1));
  },{passive:false});
  addEventListener("keydown",e=>{
    if(e.key==="Tab"){ halt(); return; }   /* the browser brings the next field into view by itself */
    const t=e.target; if(!glides||e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||!t.closest||t.closest("input, textarea, select, [contenteditable], [role=tab]")||(e.key===" "&&t.closest("a, button, summary"))) return;
    const page=innerHeight*0.86, by={ArrowDown:110,ArrowUp:-110,PageDown:page,PageUp:-page," ":e.shiftKey?-page:page}[e.key];
    if(by&&inner(t,by)) return;   /* a box that scrolls by itself, like a long text */
    if(by){ e.preventDefault(); if(Math.abs(by)>200) push(by,0.05,0.13); else push(by,0.028,0.09); }
    else if(e.key==="Home"||e.key==="End"){ e.preventDefault(); travel(e.key==="Home"?0:limit()); }
  });
  addEventListener("pointerdown",e=>{ if(e.pointerType!=="mouse"||e.button===1) halt(); },{passive:true});
}

/* ─── THE CLOCK ────────────────────────────────────────────── */
let last=0, busy=0, count=0, late=0;
function step(now){
  requestAnimationFrame(step); if(document.hidden){ last=0; return; }
  const gap=last?now-last:16.7, dt=Math.min(gap,50)/1000; last=now;
  /* if this computer can't keep up while the page glides, the browser scrolls by itself from here on */
  if(on&&gap<400){ busy+=gap; if(++count===50){ late=busy/count>34?late+1:0; if(late===3){ glides=false; halt(); } busy=count=0; } }
  glide(dt);
  const y=scrollY, v=clamp((y-flow.y)/Math.max(gap/1000,0.004),-12000,12000); flow.y=y;
  flow.speed+=(v-flow.speed)*(1-Math.exp(-dt/0.045)); if(Math.abs(flow.speed)<1&&!v) flow.speed=0;
  const goal=1-Math.exp(-Math.abs(flow.speed)/420), move=flow.move+(goal-flow.move)*(1-Math.exp(-dt/(goal>flow.move?0.1:0.24))); flow.move=Math.abs(move-goal)<0.0005?goal:move;
  for(const f of parts) f(now,dt,gap);
}
requestAnimationFrame(step);
return Object.assign(flow,{travel,place,each(f){ parts.push(f); },
  /* move the page by hand, without a glide under way pulling it back */
  shift(by){ if(!by) return; const go=on; scrollTo({top:scrollY+by,behavior:"instant"}); flow.y=scrollY; if(go){ at+=scrollY-set; to+=scrollY-set; if(trip){ trip.from+=scrollY-set; trip.to+=scrollY-set; } set=scrollY; } },
  get glides(){ return glides; } });
})();

/* ============================================================
   THE STAGE
   A small 3D engine for one picture: polished metal in a black photo studio,
   with the land from the portfolio behind it. Plain WebGL2, no libraries.
   A project says what stands on the stage (metal parts, balls, rods, light);
   the stage draws it, turns it, and names it. Without WebGL2 the same things
   are drawn with lines.
   ============================================================ */
const TAU=Math.PI*2, clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v)), mix=(a,b,t)=>a+(b-a)*t, ease=t=>{ t=clamp(t); return t*t*(3-2*t); }, out3=t=>1-Math.pow(1-clamp(t),3);
const hash=n=>{ const s=Math.sin(n*12.9898+4.1)*43758.5453; return s-Math.floor(s); };
const quat={
  axis(x,y,z,a){ const l=Math.hypot(x,y,z)||1, s=Math.sin(a/2)/l; return [x*s,y*s,z*s,Math.cos(a/2)]; },
  mul:(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1], a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0], a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3], a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]],
  turn(q,v){ const [x,y,z,w]=q, a=y*v[2]-z*v[1]+w*v[0], b=z*v[0]-x*v[2]+w*v[1], c=x*v[1]-y*v[0]+w*v[2]; return [v[0]+2*(y*c-z*b), v[1]+2*(z*a-x*c), v[2]+2*(x*b-y*a)]; },
  /* the shortest turn that takes one direction to another */
  between(a,b){ const d=a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; if(d<-0.9999) return quat.axis(Math.abs(a[0])<0.9?1:0,Math.abs(a[0])<0.9?0:1,0,Math.PI); const q=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0],1+d], l=Math.hypot(...q); return q.map(v=>v/l); }
};

/* ─── SHAPES ───────────────────────────────────────────────── */
/* a shape is points (place, normal, u, v, part), triangles, and lines for the plain drawing */
const Shape={
  /* a closed outline of [radius, depth, part] turned around the z axis */
  ring(outline,n=160,wires=[]){
    const p=[], t=[], m=outline.length;
    for(let k=0;k<m;k++){
      const [r0,z0,part=0]=outline[k], [r1,z1]=outline[(k+1)%m], l=Math.hypot(r1-r0,z1-z0)||1, nr=(z0-z1)/l*-1, nz=(r1-r0)/l*-1, from=p.length/9;
      for(let i=0;i<=n;i++){ const a=i/n*TAU, c=Math.cos(a), s=Math.sin(a); p.push(c*r0,s*r0,z0,c*nr,s*nr,nz,i/n,0,part, c*r1,s*r1,z1,c*nr,s*nr,nz,i/n,1,part); }
      for(let i=0;i<n;i++){ const q=from+i*2; t.push(q,q+1,q+2,q+1,q+3,q+2); }
    }
    const hoop=(r,z)=>Array.from({length:65},(_,i)=>[Math.cos(i/64*TAU)*r,Math.sin(i/64*TAU)*r,z]);
    return {p,t,wire:wires.map(w=>hoop(...w))};
  },
  /* a box from -1 to 1 with cut edges, so that they catch the light */
  box(cut=0.08,sx=1,sy=1,sz=1){
    const p=[], t=[], S=[sx,sy,sz], b=S.map(s=>cut/s), face=(pts,n,part,uv)=>{ const f=p.length/9; pts.forEach((q,i)=>p.push(...q,...n,uv[i][0],uv[i][1],part)); for(let i=1;i<pts.length-1;i++) t.push(f,f+i,f+i+1); };
    const uv=[[0,0],[1,0],[1,1],[0,1]];
    for(let ax=0;ax<3;ax++) for(const s of [-1,1]){
      const u=(ax+1)%3, v=(ax+2)%3, at=(a,c)=>{ const q=[0,0,0]; q[ax]=s; q[u]=a*(1-b[u]); q[v]=c*(1-b[v]); return q; }, n=[0,0,0]; n[ax]=s;
      face([at(-1,-1),at(1,-1),at(1,1),at(-1,1)],n,ax===2?(s>0?1:2):0,uv);
    }
    for(let ax=0;ax<3;ax++){ const u=(ax+1)%3, v=(ax+2)%3; for(const a of [-1,1]) for(const c of [-1,1]){
      const e=(w,k)=>{ const q=[0,0,0]; q[ax]=w*(1-b[ax]); q[u]=a*(k?1-b[u]:1); q[v]=c*(k?1:1-b[v]); return q; }, n=[0,0,0]; n[u]=a*Math.SQRT1_2; n[v]=c*Math.SQRT1_2; face([e(-1,0),e(1,0),e(1,1),e(-1,1)],n,3,uv); } }
    for(const a of [-1,1]) for(const c of [-1,1]) for(const d of [-1,1]) face([[a,c*(1-b[1]),d*(1-b[2])],[a*(1-b[0]),c,d*(1-b[2])],[a*(1-b[0]),c*(1-b[1]),d]],[a,c,d].map(q=>q/Math.sqrt(3)),3,uv);
    const w=[]; for(const s of [-1,1]) w.push([[-1,-1,s],[1,-1,s],[1,1,s],[-1,1,s],[-1,-1,s]]); for(const a of [-1,1]) for(const c of [-1,1]) w.push([[a,c,-1],[a,c,1]]);
    return {p,t,wire:w};
  },
  /* flat faces from corner points: crystals */
  solid(points,faces){
    const p=[], t=[], w=[]; faces.forEach(f=>{ const q=f.map(i=>points[i]), a=q[0], b=q[1], c=q[2], u=[0,1,2].map(i=>b[i]-a[i]), v=[0,1,2].map(i=>c[i]-a[i]); let n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]; const l=Math.hypot(...n), s=(n[0]*a[0]+n[1]*a[1]+n[2]*a[2])<0?-1:1; n=n.map(x=>x/l*s); const from=p.length/9; q.forEach((x,i)=>p.push(...x,...n,i===1?1:0,i>1?1:0,0)); for(let i=1;i<q.length-1;i++) t.push(from,from+i,from+i+1); w.push([...q,q[0]]); });
    return {p,t,wire:w};
  },
  ball(n=48,m=96,wires=true){
    const p=[], t=[], w=[]; for(let j=0;j<=n;j++) for(let i=0;i<=m;i++){ const b=j/n*Math.PI, a=i/m*TAU, x=Math.sin(b)*Math.cos(a), y=Math.cos(b), z=Math.sin(b)*Math.sin(a); p.push(x,y,z,x,y,z,i/m,j/n,0); }
    for(let j=0;j<n;j++) for(let i=0;i<m;i++){ const q=j*(m+1)+i; t.push(q,q+1,q+m+1,q+1,q+m+2,q+m+1); }
    if(wires){ for(let k=1;k<8;k++) w.push(Array.from({length:49},(_,i)=>{ const b=k/8*Math.PI, a=i/48*TAU; return [Math.sin(b)*Math.cos(a),Math.cos(b),Math.sin(b)*Math.sin(a)]; })); for(let k=0;k<8;k++) w.push(Array.from({length:33},(_,i)=>{ const b=i/32*Math.PI, a=k/8*TAU; return [Math.sin(b)*Math.cos(a),Math.cos(b),Math.sin(b)*Math.sin(a)]; })); }
    return {p,t,wire:w};
  }
};

/* ─── SHADERS ──────────────────────────────────────────────── */
const GLSL=`#version 300 es
precision highp float; precision highp int;
const float PI = 3.14159265, TAU = 6.2831853; const vec3 INK = vec3(.93, .96, 1.), NIGHT = vec3(.0118, .0118, .0196);
/* uCam: yaw, pitch, distance, focal length. uView: middle of the picture, its size. uMore: time, how far it has risen, near, far. uFog: where things begin to sink into the dark, and where they are gone */
uniform vec4 uCam, uView, uMore; uniform vec3 uAim; uniform vec4 uDisc; uniform vec2 uLook, uFog, uFlip; uniform float uQ;   /* uQ: the scale it is drawn at. A line is never thinner than a pixel, so at a smaller scale it is dimmer instead. uFlip: 1 while the mirror picture in the floor is drawn, and how high the floor is */
vec3 swing(vec3 p) {
  float c = cos(uCam.x), s = sin(uCam.x), C = cos(uCam.y), S = sin(uCam.y); vec3 q = vec3(p.x * c + p.z * s, p.y, p.z * c - p.x * s);
  return vec3(q.x, q.y * C - q.z * S, q.y * S + q.z * C);
}
vec3 turn(vec3 p) { if (uFlip.x > .5) p.y = 2. * uFlip.y - p.y; return swing(p - uAim); }
vec3 spin(vec3 n) { if (uFlip.x > .5) n.y = -n.y; return swing(n); }
/* the mirror picture is strongest where a thing touches the floor */
float sink(vec3 p) { return uFlip.x > .5 ? .62 * exp(-1.35 * (p.y - uFlip.y)) * step(uFlip.y, p.y) : 1.; }
/* and it is seen only through the glass: where the way from the eye to it meets the floor inside the table */
float inside(vec3 q) { vec3 eye = vec3(0., 0., uCam.z), up = swing(vec3(0., 1., 0.)), at = swing(vec3(0., uFlip.y, 0.) - uAim), d = q - eye; vec3 x = eye + d * dot(at - eye, up) / dot(d, up) - at; vec2 p = (vec2(dot(x, swing(vec3(1., 0., 0.))), dot(x, swing(vec3(0., 0., 1.)))) - uDisc.xy) / uDisc.zw; return smoothstep(.985, .97, length(p)); }
vec4 shine(float c, float fade) { return uFlip.x > .5 ? vec4(INK * c * fade, 0.) : vec4(mix(NIGHT, INK * c, clamp(fade, 0., 1.)), 1.); }
float deep(float w) { float n = uMore.z, f = uMore.w; return ((f + n) * w - 2. * f * n) / (f - n); }
vec4 lens(vec3 q) { float w = uCam.z - q.z; vec2 px = uView.xy + uCam.w * vec2(q.x, -q.y) / w; return vec4((px / uView.zw * vec2(2., -2.) + vec2(-1., 1.)) * w, deep(w), w); }
/* a photo studio in black and white: soft boxes, strip lights, dark floor */
float studio(vec3 r) {
  float box = smoothstep(.6, .76, r.y) * smoothstep(.99, .86, r.y) * smoothstep(.62, .2, abs(r.x + .1)) * 1.1;
  float bar = smoothstep(.055, .012, abs(r.y - .42 - .14 * r.x)) * smoothstep(1., .5, abs(r.x)) * .95;
  float left = smoothstep(.13, .03, abs(r.x + .72 - .2 * r.y)) * smoothstep(-.5, .1, r.y) * 1.15;
  float right = smoothstep(.2, .05, abs(r.x - .64)) * smoothstep(-.2, .2, r.y) * smoothstep(.85, .4, r.y) * .7;
  float slats = smoothstep(.16, .05, abs(r.x - .22 - .1 * r.y)) * smoothstep(-.62, -.5, r.y) * smoothstep(.02, -.1, r.y) * smoothstep(.34, .5, abs(fract(r.y * 9.) - .5) + .12) * .5;
  float rim = smoothstep(.03, .004, abs(r.y + .16)) * smoothstep(1., .2, abs(r.x)) * .4;
  return .014 + .09 * smoothstep(-.3, 1., r.y) * (1. - .5 * abs(r.x)) + box + bar + left + right + slats + rim;
}
vec3 look(vec3 r) { r.xz = mat2(cos(uLook.x), -sin(uLook.x), sin(uLook.x), cos(uLook.x)) * r.xz; r.y += uLook.y; return r; }
/* how much light a piece of polished metal sends to the eye */
float metal(vec3 n, vec3 v, vec3 at, float rough) {
  vec3 r = look(reflect(-v, n)); float fres = pow(1. - max(dot(n, v), 0.), 4.);
  float c = studio(normalize(r + at * vec3(.24, .16, .12))) * (.8 + .5 * fres) + .14 * fres;
  c += .6 * smoothstep(.2, .03, abs(r.x + .5 - .1 * r.y)) * smoothstep(-.95, -.1, r.y) + .34 * smoothstep(.12, .02, abs(r.x - .58 + .1 * r.y)) * smoothstep(-.8, .2, r.y);
  c += .13 * pow(max(dot(n, normalize(vec3(-.5, .6, .62))), 0.), 1.5) + .03; return mix(1. - exp(-c * 1.35), .16 + .3 * max(dot(n, normalize(vec3(-.4, .7, .6))), 0.), rough);
}
float rule(float x, float w) { return (1. - smoothstep(.4, 1.5, abs(fract(x + .5) - .5) / w)) * smoothstep(.5, .12, w * uQ) * uQ; }
float haze(float w) { return 1. - smoothstep(uFog.x, uFog.y, w); }
`;
const METAL_VS=GLSL+`
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec3 aU;
layout(location=3) in vec4 iT; layout(location=4) in vec4 iQ; layout(location=5) in vec4 iS; layout(location=6) in vec4 iG;
out vec3 vN, vP, vU, vO; flat out vec4 vG; flat out vec2 vK; out float vW, vSink;
vec3 rot(vec4 q, vec3 v) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() { vO = aP * iS.xyz; vec3 w0 = iT.xyz + rot(iQ, vO), q = turn(w0); vSink = sink(w0); vN = spin(rot(iQ, aN / iS.xyz)); vP = q; vU = aU; vG = iG; vK = vec2(iS.w, iT.w); vW = uCam.z - q.z; gl_Position = lens(q); }`;
/* the project's own skin() engraves the parts and lights them */
const METAL_FS=skin=>GLSL+`
in vec3 vN, vP, vU, vO; flat in vec4 vG; flat in vec2 vK; in float vW, vSink; out vec4 o;
${skin||"float skin(float c, float kind, vec3 u, vec4 g, vec3 at, float seed, vec3 n) { return c * (1. + g.x) + g.x * .5; }"}
void main() {
  vec3 v = normalize(vec3(0., 0., uCam.z) - vP), n = normalize(vN); if (dot(n, v) < 0.) n = -n;
  float c = skin(metal(n, v, vP, 0.), vK.x, vU, vG, vO, vK.y, n); if (vSink < .004) discard; o = shine(min(c, 1.4), vG.w * haze(vW) * uMore.y * vSink * (uFlip.x > .5 ? inside(vP) : 1.));
}`;
const BALL_VS=GLSL+`
layout(location=0) in vec4 a; layout(location=1) in vec4 b; uniform float uDpr; out vec3 vC; out float vR, vPx, vSink; flat out vec4 vB;
void main() { vec3 q = turn(a.xyz); vSink = sink(a.xyz); vC = q; vR = a.w; vB = b; gl_Position = lens(q); vPx = max(a.w * uCam.w / gl_Position.w, .6); gl_PointSize = (vPx * 2. + 2.) * uDpr; if (b.w < .004) gl_Position = vec4(2., 2., 2., 1.); }`;
const BALL_FS=GLSL+`
in vec3 vC; in float vR, vPx, vSink; flat in vec4 vB; uniform float uDpr; out vec4 o;
void main() {
  vec2 p = (gl_PointCoord * 2. - 1.) * vec2(1., -1.) * (vPx + 1.) / vPx; float d = length(p), px = 1. / (vPx * uDpr), cover = 1. - smoothstep(1. - px, 1. + px, d); if (cover < .02) discard;
  float z = sqrt(max(1. - d * d, 0.)); vec3 n = vec3(p, z), v = normalize(vec3(0., 0., uCam.z) - vC); float c = metal(normalize(n + vec3(0., 0., .02)), v, vC, 0.);
  c = c * vB.y + vB.x * (.35 + .75 * z); float w = uCam.z - vC.z - z * vR; gl_FragDepth = deep(w) / w * .5 + .5;
  o = shine(min(c, 1.5), vB.w * haze(w) * uMore.y * vSink * (uFlip.x > .5 ? inside(vC) : 1.)); o = uFlip.x > .5 ? o * cover : vec4(o.rgb, cover);
}`;
const ROD_VS=GLSL+`
layout(location=0) in vec2 aP; layout(location=1) in vec4 iA; layout(location=2) in vec4 iB; layout(location=3) in vec4 iC;
out vec3 vSide, vUp, vAt; out vec2 vT; flat out vec4 vC; flat out float vL, vGlow; out float vW, vPx, vSink;
void main() {
  vSink = sink(mix(iA.xyz, iB.xyz, aP.x)); vec3 A = turn(iA.xyz), B = turn(iB.xyz), d = B - A; float L = length(d); vec3 q = mix(A, B, aP.x), eye = vec3(0., 0., uCam.z) - q; vec3 side = cross(d, eye); side = normalize(length(side) < 1e-6 ? vec3(1., 0., 0.) : side);
  float w = uCam.z - q.z, r = max(iA.w, .55 * w / uCam.w), grow = r + .8 * w / uCam.w; q += side * aP.y * grow; vSide = side; vUp = normalize(cross(side, d)); if (dot(vUp, eye) < 0.) vUp = -vUp;
  vT = vec2(aP.x, aP.y * grow / r); vPx = r * uCam.w / w; vC = iC; vGlow = iB.w; vL = L; vW = w; vAt = q; gl_Position = lens(q); if (L < 1e-5 || iC.w < .004) gl_Position = vec4(2., 2., 2., 1.);
}`;
/* iC: where a pulse of light is along the rod (-1 for none), how fast light flows, how bright the metal is, how far it has faded in */
const ROD_FS=GLSL+`
in vec3 vSide, vUp, vAt; in vec2 vT; flat in vec4 vC; flat in float vL, vGlow; in float vW, vPx, vSink; uniform float uDpr; out vec4 o;
void main() {
  float s = vT.y, e = 1. / (vPx * uDpr), cover = 1. - smoothstep(1. - e, 1. + e, abs(s)); if (cover < .02) discard; float z = sqrt(max(1. - s * s, 0.)); vec3 n = normalize(vSide * s + vUp * z), v = normalize(vec3(0., 0., uCam.z) - vAt);
  float c = metal(n, v, vAt, 0.) * vC.z + vGlow * (.4 + .7 * z), p = (vT.x - vC.x) * vL; c += step(-.5, vC.x) * (exp(-p * p * 90.) * 1.5 + .5 * exp(-max(-p, 0.) * 5.) * step(p, 0.));
  if (vC.y > 0.) { float f = fract(vT.x * vL * 1.6 - uMore.x * vC.y); c += (.12 + 1.1 * pow(f, 7.)) * (.4 + .6 * z); }
  o = shine(min(c, 1.5), vC.w * haze(vW) * uMore.y * vSink * (uFlip.x > .5 ? inside(vAt) : 1.)); o = uFlip.x > .5 ? o * cover : vec4(o.rgb, cover);
}`;
const GLOW_VS=GLSL+`
layout(location=0) in vec4 a; layout(location=1) in vec4 b; uniform float uDpr; out float vI; void main() { vec3 q = turn(a.xyz); gl_Position = lens(q); float w = gl_Position.w; vI = b.x * haze(w) * uMore.y * sink(a.xyz) * (uFlip.x > .5 ? inside(q) : 1.); gl_PointSize = min(a.w * uCam.w / w * 2. * uDpr, 1000.); if (vI < .003) gl_Position = vec4(2., 2., 2., 1.); }`;
const GLOW_FS=GLSL+`in float vI; out vec4 o; void main() { float d = length(gl_PointCoord * 2. - 1.), k = max(1. - d, 0.); o = vec4(INK * (k * k * k * .8 + .2 * k * k) * vI, 0.); }`;
/* grains and streaks: a quad from tail to head, soft at the edges */
const SPARK_VS=GLSL+`
layout(location=0) in vec2 aP; layout(location=1) in vec4 iA; layout(location=2) in vec4 iB; out vec2 vT; out float vI;
void main() { vec4 A = lens(turn(iA.xyz)), B = lens(turn(iB.xyz)); vec2 a = A.xy / A.w * uView.zw * .5, b = B.xy / B.w * uView.zw * .5, d = b - a; float l = length(d); d = l < .01 ? vec2(1., 0.) : d / l; float r = max(iA.w * uCam.w / B.w, .8); vec2 n = vec2(-d.y, d.x), p = mix(a - d * r, b + d * r, aP.x) + n * aP.y * r;
  vT = vec2(aP.x * (l + 2. * r) / r, aP.y); vI = iB.w * haze(B.w) * uMore.y * sink(iB.xyz) * (uFlip.x > .5 ? inside(turn(iB.xyz)) : 1.); float w = mix(A.w, B.w, aP.x), z = mix(A.z / A.w, B.z / B.w, aP.x); gl_Position = vec4(p / (uView.zw * .5) * w, z * w, w); if (vI < .004 || A.w < uMore.z || B.w < uMore.z) gl_Position = vec4(2., 2., 2., 1.); }`;
const SPARK_FS=GLSL+`in vec2 vT; in float vI; out vec4 o; uniform float uDpr; void main() { float k = max(1. - vT.y * vT.y, 0.); o = vec4(INK * k * k * vI, 0.); }`;

/* the floor: a round table of black glass with rings cut into it. Light runs outward when something happens */
const FLOOR_VS=GLSL+`
layout(location=0) in vec2 aP; out vec2 vP; out float vW; void main() { vP = vec2(aP.x * 2. - 1., aP.y) * 1.06; vec3 q = turn(vec3(uDisc.x + vP.x * uDisc.z, uFlip.y, uDisc.y + vP.y * uDisc.w)); vW = uCam.z - q.z; gl_Position = lens(q); if (uCam.z - q.z < uMore.z) gl_Position.w = max(gl_Position.w, .01); }`;
const FLOOR_FS=GLSL+`
in vec2 vP; in float vW; uniform vec4 uRoom; uniform vec3 uRing; uniform float uDpr, uPart; out vec4 o;
void main() {
  float r = length(vP), a = atan(vP.y, vP.x) / TAU, w = fwidth(r), wa = max(fwidth(vP.x), fwidth(vP.y)) / (TAU * max(r, .05)); if (r > 1.03) discard;
  float edge = smoothstep(1. + w, 1. - w, r), rings = 0.; if (uPart < .5) { o = vec4(0., 0., 0., edge * .66 * haze(vW - 1.2) * uMore.y); return; } float R[6] = float[6](.3, .52, .55, .8, .965, 1.);
  for (int i = 0; i < 6; i++) rings += uQ * (1. - smoothstep(.6, 1.7, abs(r - R[i]) / w)) * (i == 5 ? .95 : i == 4 ? .3 : i == 3 ? .5 : .24);
  float t = uMore.x * .012, tick = rule((a + t) * 180., wa * 180.) * step(.905, r) * step(r, .95) * .5 + rule((a + t) * 36., wa * 36.) * step(.875, r) * step(r, .965) * .7 + rule((a - t * 2.) * 72., wa * 72.) * step(.525, r) * step(r, .546) * .6 + rule(a * 12., wa * 12.) * step(.3, r) * step(r, .8) * .1;
  float chase = pow(.5 + .5 * cos(TAU * (a * 2. - uMore.x * .05)), 24.) * smoothstep(.79, .8, r) * smoothstep(.812, .802, r);
  float wave = uRing.y * exp(-pow((r - uRing.x) * 13., 2.)) * (.5 + .5 * rule(r * 40., w * 40.));
  float pool = exp(-r * r * 2.6) * .13 * uRing.z, glass = edge * .016 * (1. - r) + pool, near_ = mix(.55, 1., smoothstep(-.9, .5, -vP.y));
  float light = ((rings + tick) * (.2 + .2 * uRing.z) + chase * .8) * edge + glass + wave * .5;
  float below = (uRoom.w * uDpr - gl_FragCoord.y) / uDpr - uRoom.y; light *= mix(1., .32, smoothstep(-6., 34., below)) * near_ * haze(vW - 1.2) * uMore.y; o = vec4(INK * light, 0.);
}`;
const SHEET_VS=`#version 300 es
layout(location=0) in vec2 aP; out vec2 vT; void main() { vT = vec2(aP.x, aP.y * .5 + .5); gl_Position = vec4(vT * 2. - 1., 0., 1.); }`;
const SHEET=`#version 300 es
precision highp float; in vec2 vT; out vec4 o; `, PART=`uniform vec4 uPart; vec4 look(sampler2D t, vec2 p) { return texture(t, min(p, uPart.zw)); }   /* uPart: how much of the picture was drawn, and the last point that belongs to it */
`;
/* spotlights from above. uAt: the middle of the scene in pixels, its size, the time */
const BEAM_FS=SHEET+`uniform vec4 uAt; uniform vec3 uSize; float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  vec2 px = vec2(vT.x * uSize.x, (1. - vT.y) * uSize.y), from = uAt.xy - vec2(0., 4.4 * uAt.z), d = px - from; float a = atan(d.x, d.y), far = length(d) / uAt.z, light = 0.;
  for (int i = 0; i < 5; i++) { float k = float(i), at = (k - 2.) * .15 + .05 * sin(uAt.w * (.13 + .03 * k) + k * 2.1), wide = .05 + .05 * hash(k + 3.), q = (a - at) / wide; light += exp(-q * q) * (.45 + .55 * hash(k * 7.7 + 1.)) * (.8 + .2 * sin(uAt.w * .4 + k * 1.7)); }
  float dust = .93 + .07 * sin(a * 60. + sin(far * 1.4 + uAt.w * .2) * 2.); light *= dust * smoothstep(.6, 3.2, far) * smoothstep(6.4, 4.4, far); o = vec4(vec3(.93, .96, 1.) * light * uSize.z, 0.);
}`;
/* bright parts are made smaller and softer in steps, and added again: light that spills over */
const DOWN_FS=SHEET+PART+`uniform sampler2D uT; uniform vec4 uStep; void main() { vec2 h = uStep.xy, p = vT * uPart.xy; vec4 c = look(uT, p) * 4. + look(uT, p - h) + look(uT, p + h) + look(uT, p + vec2(h.x, -h.y)) + look(uT, p - vec2(h.x, -h.y)); c /= 8.; float l = max(c.r, max(c.g, c.b)); o = vec4(c.rgb * (uStep.z > 0. ? smoothstep(uStep.z, 1.02, l) : 1.), 1.); }`;
const UP_FS=SHEET+PART+`uniform sampler2D uT; uniform vec4 uStep; void main() { vec2 h = uStep.xy, p = vT * uPart.xy; vec4 c = look(uT, p + vec2(-h.x * 2., 0.)) + look(uT, p + vec2(h.x * 2., 0.)) + look(uT, p + vec2(0., h.y * 2.)) + look(uT, p - vec2(0., h.y * 2.)) + 2. * (look(uT, p + h) + look(uT, p - h) + look(uT, p + vec2(h.x, -h.y)) + look(uT, p - vec2(h.x, -h.y))); o = vec4(c.rgb / 12. * uStep.z, 1.); }`;
const STREAK_FS=SHEET+PART+`uniform sampler2D uT; uniform vec4 uStep; void main() { vec2 p = vT * uPart.xy; vec3 c = vec3(0.); float all = 0.; for (int i = -14; i <= 14; i++) { float w = exp(-abs(float(i)) * .2); vec3 q = look(uT, p + vec2(float(i) * 1.7 * uStep.x, 0.)).rgb; c += q * q * w; all += w; } o = vec4(c / all * uStep.z, 1.); }`;
/* the finished picture: the scene, the light around it, and a grain too fine to see that keeps dark gradients smooth */
const LAST_FS=SHEET+PART+`uniform sampler2D uT, uB, uL; uniform vec4 uMix; uniform vec4 uEnd; float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() { vec2 p = vT * uPart.xy; vec4 c = look(uT, p); vec3 b = texture(uB, min(p, uEnd.xy)).rgb * uMix.x + texture(uL, min(p, uEnd.zw)).rgb * uMix.y, grain = vec3((hash(gl_FragCoord.xy + fract(uMix.z) * 61.) + hash(gl_FragCoord.yx + 17.) - 1.) / 255.); o = vec4(c.rgb + b * (1. - .45 * c.rgb) + grain * step(.0001, c.r + c.a + b.r), c.a); }`;

/* The land behind it, the same as on the portfolio: the size of a complex
   function as height, with its level curves. One well follows the cursor. */
const LAND=`#version 300 es
precision highp float; precision highp int;
const vec3 INK = vec3(.93, .96, 1.); uniform float uTime; uniform vec2 uZ, uPlace[6];
void field(vec2 w, out float m, out float arg, out vec2 g) {
  float up = 1., down = 1.; vec2 c = vec2(1., 0.); g = vec2(0.);
  for (int i = 0; i < 6; i += 2) {
    vec2 a = w - uPlace[i], b = w - uPlace[i + 1]; float ra = dot(a, a) + .009, rb = dot(b, b) + .009;
    up *= ra; down *= rb; g += vec2(a.x, -a.y) / ra - vec2(b.x, -b.y) / rb;
    vec2 q = vec2(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y); c = vec2(c.x * q.x - c.y * q.y, c.x * q.y + c.y * q.x);
  }
  m = .5 * log(up / down); arg = atan(c.y, c.x);
}
vec3 ripple(vec2 w) { vec2 a = w - uZ; float d = length(a) + 1e-5, p = d * 15. - uTime * 3.4, k = .035 * exp(-d * 1.7), s = sin(p); return vec3(k * s, a / d * k * (15. * cos(p) - 1.7 * s)); }
`;
const LAND_VS=LAND+`
layout(location=0) in vec4 a; uniform vec4 uC; uniform float uF; out vec3 vP; out float vD;
const vec3 CAM = vec3(1.3, 4.3, .2);
void main() {
  float d = .7 + 15. * a.y * a.y * (.35 + .65 * a.y), z = CAM.y - d, x = (a.x * 2. - 1.) * (1.2 + 1.45 * d), m, g_; vec2 g, w = vec2(x, -z) * .5; field(w, m, g_, g);
  float h = (1.5 * m / (1. + .42 * abs(m)) + ripple(w).x) * smoothstep(15., 10., d); vec3 p = vec3(x, h - CAM.x, z - CAM.y); float c = cos(CAM.z), s = sin(CAM.z);
  p.yz = vec2(p.y * c - p.z * s, p.y * s + p.z * c); vP = vec3(x, h, z); vD = -p.z;
  gl_Position = vec4((uC.x * 2. / uC.z - 1.) * vD + 2. * uF * p.x / uC.z, (1. - uC.y * 2. / uC.w) * vD + 2. * uF * p.y / uC.w, 1.05 * vD - .8, vD);
}`;
const LAND_FS=LAND+`
in vec3 vP; in float vD; uniform float uDpr, uAlpha, uQ, uH; uniform vec4 uC, uText, uDisc; out vec4 o;
float rule(float x, float w) { return (1. - smoothstep(.5, 1.5, abs(fract(x + .5) - .5) / w)) * smoothstep(.42, .1, w * uQ) * uQ; }
void main() {
  vec2 px = vec2(gl_FragCoord.x, uH - gl_FragCoord.y) / uDpr, w = vec2(vP.x, -vP.z) * .5, dx = dFdx(w), dy = dFdy(w), g; float m, a;
  vec2 e = max(abs(px - uText.xy) - uText.zw, 0.), q_ = (px - uDisc.xy) / uDisc.zw;
  float fade = smoothstep(13.5, 4.5, vD) * smoothstep(.75, 1.7, vD) * mix(.12, 1., smoothstep(0., 200., length(e))) * mix(.1, 1., smoothstep(.55, 1.45, length(q_))) * uAlpha;
  if (fade < .002) { o = vec4(.0118, .0118, .0196, 1.); return; }
  field(w, m, a, g);
  vec2 lx = vec2(g.x * dx.x - g.y * dx.y, g.x * dx.y + g.y * dx.x), ly = vec2(g.x * dy.x - g.y * dy.y, g.x * dy.y + g.y * dy.x);
  float k = 32. / 6.2832, dm = length(vec2(lx.x, ly.x)) * k, da = length(vec2(lx.y, ly.y)) * k, A = a * k, M = m * k;
  float la = rule(A, da) + .38 * rule(A * 3., da * 3.), lm = rule(M, dm) + .38 * rule(M * 3., dm * 3.);
  float q = 1. + .42 * abs(m); vec2 up = 1.5 / (q * q) * vec2(g.x, -g.y) + ripple(w).yz; vec3 n = normalize(vec3(-up.x * .5, 1., up.y * .5)), v = normalize(vec3(0., 1.3, 4.3) - vP), r = reflect(-v, n);
  float tilt = 1. - n.y, metal = tilt * (.42 * max(dot(n, normalize(vec3(-.75, .3, .5))), 0.) + .3 * pow(max(dot(r, normalize(vec3(.6, .5, -.4))), 0.), 8.));
  float pulse = pow(.5 + .5 * sin(m * 4.5 - uTime * 1.2), 6.), light = metal + la * (.34 + .8 * pulse) + lm * (.24 + .55 * pulse);
  o = vec4(INK * light * fade + vec3(.0118, .0118, .0196), 1.);
}`;

/* ─── THE STAGE ────────────────────────────────────────────── */
function Stage(options){
const still=matchMedia("(prefers-reduced-motion: reduce)").matches, lite=matchMedia("(max-width: 1020px), (hover: none) and (pointer: coarse)").matches;
const {host,box,shapes={},skin="",update,words=()=>null,onPick=()=>-1,fog=[99,100],hit=0}=options, base={yaw:0,pitch:0.3,dist:7,wide:2,high:2,near:0.6,far:40,aim:[0,0,0],side:[10,10,10,10],swing:0.07,...options.cam};
const cam={yaw:base.yaw,pitch:base.pitch,dist:base.dist,F:900,x:0,y:0,W:0,H:0,aim:[...base.aim]}, goal={x:0,y:0,R:0,F0:0,text:[0,0,0,0]}, pointer={x:0,y:0,tx:0,ty:0,zx:0.6,zy:0.4,sx:0.6,sy:0.4};
if(options.floor) shapes["_rim"]=Shape.ring([[0.985,0.012,1],[1.012,0.012,3],[1.02,0.002,0],[1.02,-0.05,0],[1.012,-0.06,2],[0.985,-0.06,4]],220,[[1.02,0]]);
let canvas, view=null, clock=0, last=0, seen=true, lost=false, dirty=true, dpr=1, text=[0,0,0,0], held=false, push=0, sway=0, tip=0, tipTo=0, rise=0, deep=options.deep||640, wide_=0, quiet=0, hover=-1, fine=1, slow=0, frames=0, stir=false, blank=false, touched=true, mouse=null;
/* what stands on the stage in this frame: lists that the project fills.
   The lists are kept from frame to frame and only filled again, so that drawing leaves nothing behind to clean up. */
const pile=()=>({a:new Float32Array(1024),n:0}), roomFor=(p,k)=>{ if(p.n+k>p.a.length){ const b=new Float32Array(Math.max(p.a.length*2,p.n+k)); b.set(p.a); p.a=b; } const n=p.n; p.n+=k; return n; };
const lists={metal:new Map(),order:[],balls:pile(),rods:pile(),glow:pile(),sparks:pile()}, clean=()=>{ for(const n of lists.order) lists.metal.get(n).n=0; lists.order.length=0; lists.balls.n=lists.rods.n=lists.glow.n=lists.sparks.n=0; };
/* the glass floor: how high, how wide, how deep. A ring of light runs over it when something happens */
const floor=options.floor||null, ring={t:9,power:0};
const S={still,lite,cam,base,pointer,get clock(){ return clock; }, get rise(){ return rise; }, get kind(){ return view?.kind; }, canvas:null, box,
  floor, touch(){ dirty=touched=true; }, ring(power=1){ touched=true; ring.t=0; ring.power=power; dirty=true; },
  metal(name,at,{q=[0,0,0,1],s=1,kind=0,glow=0,lit=0,more=0,fade=1,seed=0}={}){ let p=lists.metal.get(name); if(!p) lists.metal.set(name,p=pile()); if(!p.n) lists.order.push(name); const i=roomFor(p,16), a=p.a, z=Array.isArray(s); a[i]=at[0]; a[i+1]=at[1]; a[i+2]=at[2]; a[i+3]=seed; a[i+4]=q[0]; a[i+5]=q[1]; a[i+6]=q[2]; a[i+7]=q[3]; a[i+8]=z?s[0]:s; a[i+9]=z?s[1]:s; a[i+10]=z?s[2]:s; a[i+11]=kind; a[i+12]=glow; a[i+13]=lit; a[i+14]=more; a[i+15]=fade; },
  ball(at,r,glow=0,tone=1,fade=1){ const i=roomFor(lists.balls,8), a=lists.balls.a; a[i]=at[0]; a[i+1]=at[1]; a[i+2]=at[2]; a[i+3]=r; a[i+4]=glow; a[i+5]=tone; a[i+6]=0; a[i+7]=fade; },
  rod(a,b,r,{glow=0,pulse=-1,flow=0,tone=1,fade=1}={}){ const i=roomFor(lists.rods,12), l=lists.rods.a; l[i]=a[0]; l[i+1]=a[1]; l[i+2]=a[2]; l[i+3]=r; l[i+4]=b[0]; l[i+5]=b[1]; l[i+6]=b[2]; l[i+7]=glow; l[i+8]=pulse; l[i+9]=flow; l[i+10]=tone; l[i+11]=fade; },
  glow(at,size,light){ const i=roomFor(lists.glow,8), a=lists.glow.a; a[i]=at[0]; a[i+1]=at[1]; a[i+2]=at[2]; a[i+3]=size; a[i+4]=light; a[i+5]=a[i+6]=a[i+7]=0; },
  spark(a,b,w,light){ const i=roomFor(lists.sparks,8), l=lists.sparks.a; l[i]=a[0]; l[i+1]=a[1]; l[i+2]=a[2]; l[i+3]=w; l[i+4]=b[0]; l[i+5]=b[1]; l[i+6]=b[2]; l[i+7]=light; },
  /* a place on the stage, in pixels of the box */
  project(p){ const q=eye(p), w=cam.dist-q[2]; return [cam.x+cam.F*q[0]/w-off[0],cam.y-cam.F*q[1]/w-off[1],w]; }, size, put, dim };
/* the names on the stage. Their size is taken once and again only when it changes, and nothing is written that is so already:
   asking for a size right after moving something makes the browser work out the whole page again */
const sizes=new WeakMap(), spots=new WeakMap(), lights=new WeakMap(), sized=new ResizeObserver(all=>{ let other=false; for(const {target:x} of all){ const w=x.offsetWidth, h=x.offsetHeight, o=sizes.get(x); if(o&&(o[0]!==w||o[1]!==h)){ sizes.set(x,[w,h]); other=true; } } if(other&&last&&seen) options.names?.(S); });
function size(x){ let s=sizes.get(x); if(!s){ s=[x.offsetWidth,x.offsetHeight]; sizes.set(x,s); sized.observe(x); } return s; }
function put(x,a,b){ const t=a==null?"translate(-999px,0)":`translate(${a.toFixed(1)}px,${b.toFixed(1)}px) translate(-50%,-50%)`; if(spots.get(x)!==t){ spots.set(x,t); x.style.transform=t; } }
function dim(x,v){ if(lights.get(x)!==v){ lights.set(x,v); x.style.opacity=v; } }
let off=[0,0], room=[0,0];
function eye(p){ const x=p[0]-cam.aim[0], y=p[1]-cam.aim[1], z=p[2]-cam.aim[2], c=Math.cos(cam.yaw), s=Math.sin(cam.yaw), C=Math.cos(cam.pitch), D=Math.sin(cam.pitch), x1=x*c+z*s, z1=z*c-x*s; return [x1,y*C-z1*D,y*D+z1*C]; }
function fit(){ const w=Math.round(cam.W*dpr), h=Math.round(cam.H*dpr); if(canvas.width!==w){ canvas.width=w; blank=true; } if(canvas.height!==h){ canvas.height=h; blank=true; } }
function measure(){
  if(!canvas) return;
  /* on a phone the scene ends just under the box, however long the text above it is */
  if(wide_!==innerWidth){ wide_=innerWidth; deep=options.deep||640; } const end=box.getBoundingClientRect().bottom-host.getBoundingClientRect().top+34;
  if(innerWidth<=1020&&end>deep) deep=Math.ceil(end/20)*20; const to=deep+"px"; if(host.style.getPropertyValue("--deep")!==to) requestAnimationFrame(()=>host.style.setProperty("--deep",to));
  const was=[cam.W,cam.H], C=canvas.getBoundingClientRect(), B=box.getBoundingClientRect(), [t,r,b,l]=typeof base.side==="function"?base.side(B.width,B.height):base.side; cam.W=canvas.clientWidth; cam.H=canvas.clientHeight; off=[B.left-C.left,B.top-C.top]; room=[B.width,B.height];
  const w=B.width-l-r, h=B.height-t-b; goal.R=Math.max(20,Math.min(w/2/base.wide,h/2/base.high)); goal.F0=goal.R*base.dist; goal.x=off[0]+l+w/2; goal.y=off[1]+t+h/2; S.room=room; S.small=B.width<620;
  const T=words(); if(T){ const q=T.getBoundingClientRect(); goal.text=[q.left-C.left+q.width/2,q.top-C.top+q.height/2,q.width*0.46,q.height*0.42]; }
  /* a longer or shorter text beside it moves the scene over a few frames. A new window size moves it at once */
  if(!last||still||cam.W!==was[0]||(!lite&&cam.H!==was[1])) settleAt();
  dpr=Math.max(1,Math.min(devicePixelRatio||1,2)*fine); blank=false; fit(); dirty=true; if(blank&&last&&seen&&view?.on) paint(0);
}
function settleAt(){ S.R=goal.R; cam.F0=goal.F0; cam.x=goal.x; cam.y=goal.y; text=[...goal.text]; }
function settleTo(dt){
  if(cam.x===goal.x&&cam.y===goal.y&&S.R===goal.R&&text.every((v,i)=>v===goal.text[i])) return false; const k=1-Math.exp(-dt/0.09), near=(a,b)=>Math.abs(b-a)<0.06?b:a+(b-a)*k;
  S.R=near(S.R,goal.R); cam.F0=S.R*base.dist; cam.x=near(cam.x,goal.x); cam.y=near(cam.y,goal.y); text=text.map((v,i)=>near(v,goal.text[i])); return true;
}

/* ─── IN METAL (WebGL2) ────────────────────────────────────── */
function metal(){
  const gl=canvas.getContext("webgl2",{alpha:lite,antialias:false,premultipliedAlpha:true,powerPreference:"high-performance"}); if(!gl) return null;
  /* all programs are handed to the graphics card together and asked for later, so the page stays free while it works on them */
  const jobs=[], side=gl.getExtension("KHR_parallel_shader_compile"), program=(vs,fs)=>{
    const p=gl.createProgram(), parts=[[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]].map(([type,src])=>{ const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); gl.attachShader(p,s); return s; });
    gl.linkProgram(p); jobs.push([p,parts]); const found={}; return {p,u:n=>found[n]||=gl.getUniformLocation(p,n)};
  };
  function ready(){
    if(gl.isContextLost()) return false; if(side&&jobs.some(([p])=>!gl.getProgramParameter(p,side.COMPLETION_STATUS_KHR))) return false;
    for(const [p,parts] of jobs) if(!gl.getProgramParameter(p,gl.LINK_STATUS)&&!gl.isContextLost()) throw new Error(parts.map(s=>gl.getShaderInfoLog(s)).join("")||gl.getProgramInfoLog(p));
    return true;
  }
  const buffer=(kind,data)=>{ const b=gl.createBuffer(); gl.bindBuffer(kind,b); gl.bufferData(kind,data,gl.STATIC_DRAW); return b; };
  const P={metal:program(METAL_VS,METAL_FS(skin)),ball:program(BALL_VS,BALL_FS),rod:program(ROD_VS,ROD_FS),glow:program(GLOW_VS,GLOW_FS),spark:program(SPARK_VS,SPARK_FS),floor:program(FLOOR_VS,FLOOR_FS),beam:program(SHEET_VS,BEAM_FS),down:program(SHEET_VS,DOWN_FS),up:program(SHEET_VS,UP_FS),streak:program(SHEET_VS,STREAK_FS),last:program(SHEET_VS,LAST_FS)}, land=lite||options.land===false?null:program(LAND_VS,LAND_FS);
  const mesh={}; for(const [n,s] of Object.entries(shapes)) mesh[n]={v:buffer(gl.ARRAY_BUFFER,new Float32Array(s.p)),i:buffer(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(s.t)),n:s.t.length};
  const quad=buffer(gl.ARRAY_BUFFER,new Float32Array([0,-1,1,-1,0,1,1,1])), flows={}; let ground, landIndex, landSize=0;
  if(land){ const n=150, p=[], t=[]; for(let j=0;j<=n;j++) for(let i=0;i<=n;i++) p.push(i/n,j/n,0,0); for(let j=0;j<n;j++) for(let i=0;i<n;i++){ const q=j*(n+1)+i; t.push(q,q+1,q+n+1,q+1,q+n+2,q+n+1); } ground=buffer(gl.ARRAY_BUFFER,new Float32Array(p)); landIndex=buffer(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(t)); landSize=t.length; }
  /* attributes: which buffer, how many numbers each, once per point (0) or once per thing (1) */
  let used=0; const attrs=(sets)=>{ let at=0; for(const [buf,sizes,per] of sets){ gl.bindBuffer(gl.ARRAY_BUFFER,buf); const step=sizes.reduce((a,b)=>a+b,0)*4; let o=0; for(const n of sizes){ gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at,n,gl.FLOAT,false,step,o); gl.vertexAttribDivisor(at,per); o+=n*4; at++; } } for(let i=at;i<used;i++){ gl.vertexAttribDivisor(i,0); gl.disableVertexAttribArray(i); } used=at; };
  const send=(name,list)=>{ const b=flows[name]||=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.bufferData(gl.ARRAY_BUFFER,list.a,gl.DYNAMIC_DRAW,0,list.n); };
  const common=({p,u})=>{ gl.useProgram(p); gl.uniform4f(u("uCam"),cam.yaw,cam.pitch,cam.dist,cam.F); gl.uniform4f(u("uView"),cam.x,cam.y,cam.W,cam.H); gl.uniform4f(u("uMore"),clock%3600,ease(rise*1.4),base.near,base.far); gl.uniform3f(u("uAim"),cam.aim[0],cam.aim[1],cam.aim[2]); gl.uniform2f(u("uFog"),fog[0],fog[1]); gl.uniform1f(u("uDpr"),dpr*q); gl.uniform1f(u("uQ"),q); gl.uniform2f(u("uFlip"),flip,floor?floor.y:0); if(floor) gl.uniform4f(u("uDisc"),floor.x||0,floor.z||0,floor.rx,floor.rz);
    gl.uniform2f(u("uLook"),cam.yaw*0.5+pointer.x*0.4+0.12*Math.sin(clock*0.5),0.05*Math.sin(clock*0.37)+pointer.y*0.1); };
  /* everything that stands in the scene, and the light in the air */
  const solid=()=>{
    common(P.metal); for(const n of lists.order){ const list=lists.metal.get(n); if(!mesh[n]) continue; attrs([[mesh[n].v,[3,3,3],0],[flows[n],[4,4,4,4],1]]); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh[n].i); gl.drawElementsInstanced(gl.TRIANGLES,mesh[n].n,gl.UNSIGNED_INT,0,list.n/16); }
    if(lists.rods.n){ common(P.rod); attrs([[quad,[2],0],[flows[".rods"],[4,4,4],1]]); gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,lists.rods.n/12); }
    if(lists.balls.n){ common(P.ball); attrs([[flows[".balls"],[4,4],0]]); gl.drawArrays(gl.POINTS,0,lists.balls.n/8); }
  }, light=()=>{
    if(lists.sparks.n){ common(P.spark); attrs([[quad,[2],0],[flows[".sparks"],[4,4],1]]); gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,lists.sparks.n/8); }
    if(lists.glow.n){ common(P.glow); attrs([[flows[".glow"],[4,4],0]]); gl.drawArrays(gl.POINTS,0,lists.glow.n/8); }
  }, sheet=({p,u},set,add)=>{ gl.useProgram(p); set(u); gl.disable(gl.DEPTH_TEST); gl.depthMask(false); if(add){ gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE); } else gl.disable(gl.BLEND); attrs([[quad,[2],0]]); gl.drawArrays(gl.TRIANGLE_STRIP,0,4); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); };
  /* the scene is drawn into a picture of its own first, so that its bright parts can spill light. Where a browser can't do that, it goes straight to the page */
  let film=null, flip=0, q=1, vw=0, vh=0;   /* q: how much of the full size is drawn, vw and vh: that in pixels */
  const part=(n)=>Math.max(1,Math.round(n*q)), share=(u,x)=>{ const a=part(x.w)/x.w, b=part(x.h)/x.h; gl.uniform4f(u("uPart"),a,b,a-0.5/x.w,b-0.5/x.h); };
  const picture=(w,h)=>{ const t=gl.createTexture(), f=gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D,t); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null); for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D,k,v); gl.bindFramebuffer(gl.FRAMEBUFFER,f); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0); return {t,f,w,h}; };
  function load(w,h){
    if(film){ [film.all,...film.steps,film.streak].forEach(x=>{ gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); }); gl.deleteRenderbuffer(film.c); gl.deleteRenderbuffer(film.d); gl.deleteFramebuffer(film.f); film=null; }
    const many=Math.min(4,gl.getParameter(gl.MAX_SAMPLES)||4), f=gl.createFramebuffer(), c=gl.createRenderbuffer(), d=gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER,c); gl.renderbufferStorageMultisample(gl.RENDERBUFFER,many,gl.RGBA8,w,h); gl.bindRenderbuffer(gl.RENDERBUFFER,d); gl.renderbufferStorageMultisample(gl.RENDERBUFFER,many,gl.DEPTH_COMPONENT24,w,h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,f); gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,c); gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,d); const good=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
    const all=picture(w,h), steps=[1,2,3,4,5].map(k=>picture(Math.max(2,Math.round(w/2**k)),Math.max(2,Math.round(h/2**k)))), streak=picture(steps[2].w,steps[2].h); film={w,h,f,c,d,all,steps,streak,good:good&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE}; gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  function develop(){
    const {w,h,all,steps,streak}=film, pass=(prog,from,to,k,add)=>{ gl.bindFramebuffer(gl.FRAMEBUFFER,to.f); gl.viewport(0,0,part(to.w),part(to.h)); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,from.t); sheet(prog,u=>{ gl.uniform1i(u("uT"),0); gl.uniform4f(u("uStep"),(prog===P.up?0.5:1)*q/from.w,(prog===P.up?0.5:1)*q/from.h,k,0); share(u,from); },add); };
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,film.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,all.f); gl.blitFramebuffer(0,0,vw,vh,0,0,vw,vh,gl.COLOR_BUFFER_BIT,gl.NEAREST); gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER,[gl.COLOR_ATTACHMENT0,gl.DEPTH_ATTACHMENT]);
    let from=all; steps.forEach((to,i)=>{ pass(P.down,from,to,i?0:0.62); from=to; }); pass(P.streak,steps[2],streak,1.5); for(let i=steps.length-1;i>0;i--) pass(P.up,steps[i],steps[i-1],0.82,true);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null); gl.viewport(0,0,w,h); [all,steps[0],streak].forEach((x,i)=>{ gl.activeTexture(gl.TEXTURE0+i); gl.bindTexture(gl.TEXTURE_2D,x.t); }); gl.activeTexture(gl.TEXTURE0);
    sheet(P.last,u=>{ gl.uniform1i(u("uT"),0); gl.uniform1i(u("uB"),1); gl.uniform1i(u("uL"),2); gl.uniform4f(u("uMix"),options.spill??0.24,options.streak??0.4,clock%61,0); share(u,all); const e=x=>[part(x.w)/x.w-0.5/x.w,part(x.h)/x.h-0.5/x.h]; gl.uniform4f(u("uEnd"),...e(steps[0]),...e(streak)); });
  }
  const PLACES=[0.6,0.4, 1.9,1.35, 3.1,0.3, -1.35,1.5, 0.35,3.2, -3.1,1.7];
  return { kind:"gl", gl, ready, timer:lite||still?null:gl.getExtension("EXT_disjoint_timer_query_webgl2"), draw(){
    if(film!==false&&(!film||film.w!==canvas.width||film.h!==canvas.height)){ load(canvas.width,canvas.height); if(!film.good) film=false; } if(film) gl.bindFramebuffer(gl.FRAMEBUFFER,film.f); flip=0; q=film?scale:1; vw=part(canvas.width); vh=part(canvas.height);
    gl.viewport(0,0,vw,vh); if(lite) gl.clearColor(0,0,0,0); else gl.clearColor(0.0118,0.0118,0.0196,1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    if(land){
      const u=land.u, spots=new Float32Array(PLACES); spots[0]=pointer.zx; spots[1]=pointer.zy; for(let i=1;i<6;i++){ const b=i*2+clock*(i%3?-0.036:0.05)*5; spots[i*2]+=0.12*Math.cos(b); spots[i*2+1]+=0.12*Math.sin(b); }
      gl.useProgram(land.p); gl.uniform1f(u("uTime"),clock%3600); gl.uniform2f(u("uZ"),spots[0],spots[1]); gl.uniform2fv(u("uPlace[0]"),spots); gl.uniform4f(u("uC"),cam.x-pointer.x*14,cam.H*0.3,cam.W,cam.H); gl.uniform1f(u("uF"),cam.H*0.95); gl.uniform1f(u("uDpr"),dpr*q); gl.uniform1f(u("uQ"),q); gl.uniform1f(u("uH"),q===1?cam.H*dpr:vh); gl.uniform1f(u("uAlpha"),(options.landLight??0.6)*ease(rise)); gl.uniform4f(u("uText"),text[0],text[1],text[2],text[3]); gl.uniform4f(u("uDisc"),cam.x,cam.y,S.R*base.wide,S.R*base.high);
      attrs([[ground,[4],0]]); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,landIndex); gl.drawElements(gl.TRIANGLES,landSize,gl.UNSIGNED_INT,0); gl.clear(gl.DEPTH_BUFFER_BIT);
    }
    sheet(P.beam,u=>{ gl.uniform4f(u("uAt"),cam.x,cam.y,S.R*Math.min(base.high,1.7)/1.55,clock%3600); gl.uniform3f(u("uSize"),cam.W,cam.H,(options.beams??0.075)*ease(rise)); },true);
    for(const n of lists.order) if(mesh[n]) send(n,lists.metal.get(n)); for(const n of ["rods","balls","sparks","glow"]) if(lists[n].n) send("."+n,lists[n]);
    if(floor){   /* the glass, the mirror picture in it, and then the lines cut into it */
      const F=(part)=>{ common(P.floor); const u=P.floor.u; gl.uniform4f(u("uRoom"),0,off[1]+room[1],cam.W,cam.H); gl.uniform3f(u("uRing"),1.15*(1-Math.exp(-ring.t*1.5)),ring.power*Math.exp(-ring.t*1.7),floor.light??1); gl.uniform1f(u("uPart"),part); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,part?gl.ONE:gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); attrs([[quad,[2],0]]); gl.drawArrays(gl.TRIANGLE_STRIP,0,4); gl.depthMask(true); };
      F(0); flip=1; gl.disable(gl.BLEND); gl.colorMask(false,false,false,false); solid(); gl.colorMask(true,true,true,true); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE); gl.depthFunc(gl.LEQUAL); solid(); gl.depthFunc(gl.LESS); gl.depthMask(false); light(); gl.depthMask(true); flip=0; gl.clear(gl.DEPTH_BUFFER_BIT); F(1);
    }
    gl.disable(gl.BLEND); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); solid(); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE); gl.depthMask(false); light(); gl.depthMask(true); gl.disable(gl.BLEND);
    if(film) develop();
  } };
}

/* ─── THE SAME THINGS IN LINES ─────────────────────────────── */
function paper(){
  const g=canvas.getContext("2d"), P=p=>{ const q=eye(p), w=cam.dist-q[2]; return [cam.x+cam.F*q[0]/w,cam.y-cam.F*q[1]/w,w]; };
  return { kind:"2d", on:true, draw(){
    g.setTransform(dpr,0,0,dpr,0,0); g.clearRect(0,0,cam.W,cam.H); g.lineJoin=g.lineCap="round"; const up=ease(rise*1.4), R=S.R*base.wide, halo=g.createRadialGradient(cam.x,cam.y,0,cam.x,cam.y,R*1.3); halo.addColorStop(0,"rgba(255,255,255,.1)"); halo.addColorStop(1,"rgba(255,255,255,0)"); g.fillStyle=halo; g.fillRect(0,0,cam.W,cam.H);
    const jobs=[], line=(a,b,w,l)=>jobs.push([(a[2]+b[2])/2,()=>{ g.beginPath(); g.moveTo(a[0],a[1]); g.lineTo(b[0],b[1]); g.lineWidth=w; g.strokeStyle=`rgba(236,240,250,${clamp(l*up,0,1).toFixed(3)})`; g.stroke(); }]);
    for(const n of lists.order){ const {a:L,n:end}=lists.metal.get(n), wire=shapes[n]?.wire||[]; for(let i=0;i<end;i+=16){ const q=L.slice(i+4,i+8), glow=L[i+12], fade=L[i+15]; if(fade<0.02) continue; for(const w of wire){ let a=null; for(const p of w){ const r=quat.turn(q,[p[0]*L[i+8],p[1]*L[i+9],p[2]*L[i+10]]), b=P([r[0]+L[i],r[1]+L[i+1],r[2]+L[i+2]]); if(a) line(a,b,1.1+glow,(0.3+0.6*glow)*fade*clamp(1.5-(b[2]-cam.dist)*0.16,0.3,1.3)); a=b; } } } }
    for(let i=0;i<lists.rods.n;i+=12){ const L=lists.rods.a, a=P(L.slice(i,i+3)), b=P(L.slice(i+4,i+7)); if(L[i+11]>0.02) line(a,b,Math.max(1,L[i+3]*2*cam.F/a[2]),(0.34+0.7*L[i+7]+(L[i+9]>0?0.35:0))*L[i+11]); }
    for(let i=0;i<lists.balls.n;i+=8){ const L=lists.balls.a, a=P(L.slice(i,i+3)), r=Math.max(0.7,L[i+3]*cam.F/a[2]), f=L[i+7]*up; if(f>0.02) jobs.push([a[2]-L[i+3],()=>{ const s=g.createRadialGradient(a[0]-r*0.35,a[1]-r*0.4,0,a[0],a[1],r), l=v=>`rgba(${v},${v},${Math.min(255,v+6)},${f.toFixed(3)})`, k=clamp(L[i+4]); s.addColorStop(0,l(255)); s.addColorStop(0.45,l(Math.round(mix(120,250,k)))); s.addColorStop(1,l(Math.round(mix(24,215,k)))); g.fillStyle=s; g.beginPath(); g.arc(a[0],a[1],r,0,TAU); g.fill(); }]); }
    jobs.sort((a,b)=>b[0]-a[0]).forEach(j=>j[1]());
    for(let i=0;i<lists.sparks.n;i+=8){ const L=lists.sparks.a, a=P(L.slice(i,i+3)), b=P(L.slice(i+4,i+7)); g.beginPath(); g.moveTo(a[0],a[1]); g.lineTo(b[0]+0.01,b[1]); g.lineWidth=Math.max(1,L[i+3]*2*cam.F/b[2]); g.strokeStyle=`rgba(255,255,255,${clamp(L[i+7]*up,0,1).toFixed(3)})`; g.stroke(); }
  } };
}

/* ─── RUN ──────────────────────────────────────────────────── */
/* soft specks of light that hang in the air in front of the scene and behind it */
function air(){ const n=options.air??16; for(let i=0;i<n;i++){ const a=hash(i*3.1), b=hash(i*5.7), c=hash(i*9.3), x=((a+clock*(0.004+0.006*b))%1-0.5)*2.5*base.wide, y=(b-0.5)*2.1*base.high+0.12*Math.sin(clock*0.23+i), z=(c-0.35)*3.2; S.glow([x,y,z],0.05+0.13*c*c,(0.05+0.09*a)*(0.6+0.4*Math.sin(clock*(0.3+0.4*b)+i*2))*Math.sin(((x/base.wide/2.5)+0.5)*Math.PI)); } }
function table(){ if(!floor) return; const q=quat.axis(1,0,0,-Math.PI/2), at=y=>[floor.x||0,y,floor.z||0], g=0.12*ring.power*Math.exp(-ring.t*2); S.metal("_rim",at(floor.y),{q,s:[floor.rx,floor.rz,1],glow:0.03+g}); S.metal("_rim",at(floor.y-0.12),{q,s:[floor.rx*1.07,floor.rz*1.09,0.8],glow:g,fade:0.8}); }
function paint(dt){
  const lift=1-ease(rise); cam.yaw=base.yaw+sway+(still?0:base.swing*Math.sin(clock*0.4)+pointer.x*0.07)-lift*0.7; cam.pitch=base.pitch+tip+(still?0:0.018*Math.sin(clock*0.31)+pointer.y*0.03)+lift*0.25; cam.dist=base.dist; cam.F=cam.F0;
  clean(); ring.t+=dt; const moving=update(S,dt,clock); air(); table(); if(view.timer) timed(view.draw); else view.draw(); return moving||ring.t<2.5;
}
/* Keeping pace with the page, on a computer. At rest the 3D is always drawn at its full size. While the page moves, a
   graphics card that can't draw it in time for every frame draws it a little smaller and stretches it: only as much as
   this card needs, and back to full as you slow down. A fast card never does it. small: the scale it has to go down to */
let scale=1, small=1, whole=0, every=16.7, late=0, calm=0, wait=0, asks=0; const asked=[], weight=s=>0.25+0.75*s*s;
function timed(draw){
  const gl=view.gl, T=view.timer, t=++asks%(Flow.move>0.1?12:4)===0&&asked.length<8?gl.createQuery():null; if(t) gl.beginQuery(T.TIME_ELAPSED_EXT,t); draw(); if(t){ gl.endQuery(T.TIME_ELAPSED_EXT); asked.push([t,scale]); }
  while(asked.length&&gl.getQueryParameter(asked[0][0],gl.QUERY_RESULT_AVAILABLE)){ const [a,s]=asked.shift(); if(!gl.getParameter(T.GPU_DISJOINT_EXT)){ const ms=gl.getQueryParameter(a,gl.QUERY_RESULT)/1e6/weight(s); whole=whole?whole+(ms-whole)*(ms>whole?0.12:0.05):ms; } gl.deleteQuery(a); }
}
function keepPace(gap){
  if(gap<60) every=clamp(every+(gap-every)*(gap<every?0.05:0.002),6.5,17);   /* how long this screen shows a frame */
  if(Flow.move>0.25&&gap<250){
    late+=((gap>every*1.45?1:0)-late)*0.08; calm=late<0.02?calm+gap:0;
    if(--wait<0&&late>0.16&&(!whole||whole*weight(small)>every*0.22)&&small>0.6){ small=Math.max(0.6,small-0.1); wait=14; late=0.08; calm=0; } else if(calm>5000&&small<1){ small=Math.min(1,small+0.05); calm=0; }
  } else if(Flow.move<0.02){
    late*=0.97; if(whole>every*0.5) small=Math.min(small,clamp(Math.sqrt(Math.max(0,every*0.5/whole-0.25)/0.75),0.6,1));   /* known before the scroll starts: half of the time is left for the page itself */
  }
  const s=1-(1-small)*ease(clamp(Flow.move*1.8)); scale=s>0.985?1:s;
}
/* and on a phone: as often as the screen does while the page moves, while you turn the scene and for the seconds after you asked for something, and 30 times a second while you read. A phone that can't do that stays at 30 */
let quick=true, woke=-9999, nudge=0, sum=0, count=0, climbs=0;
function often(t,gap){
  if(touched){ touched=false; nudge=t; } if(Flow.move>0.03||held||(stir&&t-nudge<6000)) woke=t; const busy=t-woke<700;
  if(gap<250){ sum+=gap; if(++count>=60){ const ms=sum/count; sum=count=0; if(quick&&busy&&ms>21) quick=false; else if(!quick&&!busy&&ms<17.6&&climbs<2){ climbs++; quick=true; } } } else sum=count=0;
  return busy&&quick?10.5:30;
}
function tick(t,_,gap){
  if(lost||!view) return; if(!view.on) try{ if(!view.ready()) return; view.on=true; }catch(e){ inLines(e); }
  if(!seen){ last=0; return; } if(mouse) point();
  if(lite){ const least=often(t,gap); if(last&&t-last<least) return; } else if(!still&&view.kind==="gl") keepPace(gap);
  /* a device that can't keep up gets a slightly coarser picture before it gets a jerky one, but never in the middle of a scroll. Nothing is left out */
  if(Flow.move>0.02) slow=frames=0; else if(last&&t-last<250){ slow+=t-last; if(++frames===90){ if(slow/90>(lite?50:34)&&dpr>1&&fine>0.55){ fine*=0.86; measure(); } slow=frames=0; } }
  const dt=last?Math.min((t-last)/1000,0.1):0.016; last=t; clock+=still?0:dt; const near=(k)=>1-Math.pow(k,dt);
  pointer.x+=(pointer.tx-pointer.x)*near(0.02); pointer.y+=(pointer.ty-pointer.y)*near(0.02); pointer.zx+=(pointer.sx-pointer.zx)*near(0.05); pointer.zy+=(pointer.sy-pointer.zy)*near(0.05);
  if(!held&&!options.stay){ push*=Math.pow(0.35,dt); tipTo*=Math.pow(0.35,dt); } sway+=(push-sway)*near(0.0004); tip+=(tipTo-tip)*near(0.0004); if(rise<1){ rise=still?1:Math.min(1,rise+dt/1.3); dirty=true; }
  /* standing still: draw only when something changed. Drawn with lines: half as often */
  if(still&&!dirty&&!held&&Math.abs(push-sway)<0.001) return; if(view.kind==="2d"&&!still){ quiet+=dt; if(quiet<0.03&&!held) return; const q=quiet; quiet=0; dirty=false; paint(q); return; }
  const glides=settleTo(still?60:dt); dirty=false; stir=paint(still?60:dt)||glides; if(stir) dirty=true;
}
/* the thing under the mouse, looked up once a frame */
function point(){ const e=mouse; mouse=null; const i=spot(e); if(i!==hover){ hover=i; S.over=i; box.style.cursor=i<0?"":"pointer"; dirty=true; } }
const spot=e=>{ const B=box.getBoundingClientRect(); return onPick(S,e.clientX-B.left,e.clientY-B.top,false); };
function inLines(e){ console.warn("The scene is drawn in lines:",e); const c=canvas.cloneNode(); canvas.replaceWith(c); canvas=S.canvas=c; seeing.observe(c); view=paper(); document.documentElement.classList.replace("gl","no-gl"); measure(); }
const seeing=new ResizeObserver(()=>measure());
function start(){
  canvas=document.createElement("canvas"); canvas.setAttribute("aria-hidden","true"); host.append(canvas); S.canvas=canvas;
  try{ view=metal(); }catch(e){ inLines(e); }
  if(!view) view=paper(); document.documentElement.classList.add(view.kind==="gl"?"gl":"no-gl",lite?"lite":"wide");
  canvas.addEventListener("webglcontextlost",e=>{ e.preventDefault(); lost=true; }); canvas.addEventListener("webglcontextrestored",()=>{ try{ asked.length=0; view=metal(); lost=false; measure(); }catch(e){ console.warn("The scene is off:",e); } });
  seeing.observe(box); seeing.observe(canvas); const T=words(); if(T) seeing.observe(T); new IntersectionObserver(e=>{ seen=e[0].isIntersecting; },{rootMargin:"60px 0px"}).observe(box);
  /* the mouse moves the light a little; a drag turns the scene; a click picks a thing */
  addEventListener("pointermove",e=>{ if(e.pointerType!=="mouse") return; pointer.tx=e.clientX/innerWidth*2-1; pointer.ty=e.clientY/innerHeight*2-1; pointer.sx=(e.clientX/innerWidth-0.32)*4.4; pointer.sy=1.6-e.clientY/innerHeight*1.9; },{passive:true}); let from=null;
  box.addEventListener("pointerdown",e=>{ if(e.target.closest("button,a,input")) return; from=[e.clientX,push,e.clientX,e.clientY,tipTo]; },{passive:true});
  addEventListener("pointermove",e=>{ if(!from) return; const by=e.clientX-from[0]; if(!held&&Math.abs(by)>(e.pointerType==="mouse"?4:12)) held=true; if(held){ push=options.stay?from[1]+by/S.R*0.6:clamp(from[1]+by/S.R*0.5,-1.4,1.4); if(e.pointerType==="mouse") tipTo=clamp(from[4]+(e.clientY-from[3])/S.R*0.3,-0.5,0.5); dirty=true; } },{passive:true});
  box.addEventListener("pointermove",e=>{ if(!from&&e.pointerType==="mouse") mouse=e; },{passive:true}); box.addEventListener("pointerleave",()=>{ mouse=null; hover=S.over=-1; });
  addEventListener("pointerup",e=>{ if(from&&!held&&Math.hypot(e.clientX-from[2],e.clientY-from[3])<8&&box.contains(e.target)&&!e.target.closest("button,a,input")){ const B=box.getBoundingClientRect(); onPick(S,e.clientX-B.left,e.clientY-B.top,true); } from=null; held=false; }); addEventListener("pointercancel",()=>{ from=null; held=false; });
  measure(); document.fonts?.ready.then(measure); Flow.each(tick); return S;
}
S.over=-1; S.start=start; return S;
}
/* names that would cover each other are eased apart, and none leaves the picture. Each place: [x, y, width, height] in the middle of the name */
function settle(P,room,pad=4){
  const keep=p=>{ p[0]=clamp(p[0],p[2]/2+2,Math.max(p[2]/2+2,room[0]-p[2]/2-2)); p[1]=clamp(p[1],p[3]/2,Math.max(p[3]/2,room[1]-p[3]/2)); };
  for(let r=0;r<10;r++){ for(let i=0;i<P.length;i++) for(let j=i+1;j<P.length;j++){ const a=P[i], b=P[j], ox=(a[2]+b[2])/2+pad-Math.abs(a[0]-b[0]), oy=(a[3]+b[3])/2+pad-Math.abs(a[1]-b[1]); if(ox<=0||oy<=0) continue; const u=ox*oy/(ox+oy)*0.55, sx=a[0]<b[0]?-1:1, sy=a[1]<b[1]?-1:1, m=ox/(ox+oy); a[0]+=sx*u*(1-m); b[0]-=sx*u*(1-m); a[1]+=sy*u*m; b[1]-=sy*u*m; } P.forEach(keep); }
  return P;
}

/* ============================================================
   THE GATES
   Every model the gateway knows is a ball of polished metal. A request sends them
   through four gates, each one narrower. A gate keeps the models that fail its
   test on its rim, and its light shows how many got through. The pick ends up
   inside a cube with four dimensions, one for each part of its quality score.
   ============================================================ */
function Scene({host,box,words,tags}){
const GATES=[[1.95,-2.35],[1.52,-1.25],[1.16,-0.25],[0.84,0.62]], CORE=[0,0,1.72], SIZE=0.4, WIDE=0.17, D=0.075, B=0.02;
const shapes={}; GATES.forEach(([R],i)=>{ const r=R-WIDE; shapes["gate"+i]=Shape.ring([[r+B,D,1],[R-B,D,3],[R,D-B,0],[R,-D+B,3],[R-B,-D,2],[r+B,-D,3],[r,-D+B,4],[r,D-B,3]],180,[[R,D],[r,D],[R,-D],[r,-D]]); }); shapes.block=Shape.box(0.2,1,1,2.2); shapes.blade=Shape.box(0.05,1,1,1); shapes.orbit=Shape.ring([[0.984,0.01,1],[1.016,0.01,3],[1.02,0.006,0],[1.02,-0.006,3],[1.016,-0.01,2],[0.984,-0.01,3],[0.98,-0.006,4],[0.98,0.006,3]],160,[[1,0.01]]);
/* the numbers a run has to show, and how far it has come */
let N=50, balls=[], run=null, wait=0, spin=0, light=[0,0,0,0], lit=[0,0,0,0], core=0, scores=[0.5,0.5,0.5,0.5], shown=[0.5,0.5,0.5,0.5], win=0, turn4=0, no=0, noTo=0;
const smooth=(a,b,x)=>ease((x-a)/(b-a));
const seedOf=i=>[hash(i*1.37+0.2),hash(i*3.11+0.7),hash(i*7.93+0.4)];
function crowd(n){ N=n; const many=Math.min(n,420); balls=Array.from({length:many},(_,i)=>{ const [a,b,c]=seedOf(i); return {a:a*TAU,b,c,r:mix(0.036,0.058,c)*(many>120?0.72:1),fate:-1,t:0,at:null}; }); }
crowd(50);
/* where a model waits before a request: a slow belt behind the first gate */
const home=(m,t)=>{ const a=m.a+t*(0.1+0.06*m.b)+spin, r=mix(1.25,2.02,Math.sqrt(m.b)); return [Math.cos(a)*r,Math.sin(a)*r*0.98,-3.0-0.75*m.c+0.1*Math.sin(t*0.6+m.a)]; };
/* the four gates' light: how much of the registry is left */
const share=k=>run?clamp(Math.sqrt(run.count[k]/run.count[0]),0.02,1):0;
function path(m,s){   /* s: 0 at the first gate, 1, 2, 3 at the next ones, 4 at the cube */
  const k=clamp(Math.floor(s),0,3), f=ease(clamp(s-k)), z=[...GATES.map(g=>g[1]),CORE[2]], r=[...GATES.map(g=>g[0]-WIDE-0.12),0.72], R=mix(r[k],r[k+1]??0.72,f)*Math.sqrt(mix(0.1,1,m.b)), a=m.a+s*1.25+spin; return [Math.cos(a)*R,Math.sin(a)*R,mix(z[k],z[k+1]??CORE[2],f)];
}
/* a corner of the four-dimensional cube, turned in four dimensions and brought back to three */
function four(p){
  let [x,y,z,w]=p; const a=turn4*0.42, b=turn4*0.27, c=turn4*0.19, R=(u,v,q)=>[u*Math.cos(q)-v*Math.sin(q),u*Math.sin(q)+v*Math.cos(q)]; [x,w]=R(x,w,a); [y,z]=R(y,z,b+0.5); [z,w]=R(z,w,c); [x,y]=R(x,y,0.3);
  const k=SIZE*1.62/(2.35-w*0.72); return [CORE[0]+x*k,CORE[1]+y*k,CORE[2]+z*k];
}
const corners=Array.from({length:16},(_,i)=>[0,1,2,3].map(b=>i>>b&1?1:-1)), edges=[]; for(let i=0;i<16;i++) for(let b=0;b<4;b++) if(!(i>>b&1)) edges.push([i,i|1<<b]);
/* lines that lean from one gate to the next and make a funnel */
const lines=[]; for(let g=0;g<3;g++) for(let i=0;i<8;i++){ const a=(i+0.5)/8*TAU; lines.push([g,a,a]); }
/* grains of light drift through the gates to the cube */
const grains=Array.from({length:240},(_,i)=>({a:hash(i*2.3)*TAU,b:hash(i*5.9),c:hash(i*8.7),f:hash(i*3.3)}));
const skin=`
float skin(float c, float kind, vec3 u, vec4 g, vec3 at, float seed, vec3 n) {
  if (kind > 1.5) {   /* the rings around the cube: a scale, and a light that runs along it */
    float m = u.x * 80., tick = rule(m, fwidth(m)) * smoothstep(.5, .55, u.y), big = rule(u.x * 8., fwidth(u.x * 8.)), run = pow(.5 + .5 * cos(TAU * (u.x - uMore.x * .16 + seed)), 40.);
    if (u.z > .5 && u.z < 2.5) c = c * .45 + .3 * tick + .45 * big + (.25 + 1.2 * g.y) * run + .12 * g.y; else c = c * 1.1 + .06 + .3 * g.y * run; return c * (1. + g.x);
  }
  if (kind > .5) {
    float t = fract(1.25 - u.x), on = smoothstep(g.y + .002, g.y - .002, t) * step(.004, g.y), soft = smoothstep(g.y + .05, g.y - .03, t) * step(.004, g.y), head = exp(-pow((t - g.y) * 60., 2.)) * step(.004, g.y);
    if (u.z > .5 && u.z < 1.5) {
      float slot = smoothstep(.24, .27, u.y) * smoothstep(.76, .73, u.y), m = t * 90., tick = rule(m, fwidth(m)) * smoothstep(.5, .53, u.y), big = rule(t * 18., fwidth(t * 18.));
      float A = u.x * TAU + uMore.x * .06, shine = pow(.5 + .5 * cos(2. * A - 1.1 + uLook.x * 2.), 14.) + .55 * pow(.5 + .5 * cos(3. * A + .7 - uLook.x * 3.), 30.); c = c * .75 + shine * .85 + .05;
      float inside = .02 + .22 * tick + .34 * big; inside = mix(inside, 1.15 - .25 * tick, on) + head * .7; c = mix(c * .8 + .16 * soft, inside, slot); c += .3 * g.x;
    } else if (u.z > 3.5) c = c * .7 + .55 * soft + .25 * g.x;
    else if (u.z > 2.5) c = c * 1.3 + .25 + .2 * soft;
    else { float m = u.x * 120.; c = c * 1.1 + .06 + .12 * rule(m, fwidth(m)) * step(u.z, .5) + .16 * soft; }
    c += g.z * .5 * (.5 + .5 * sin(uMore.x * 9. - t * 30.));
  }
  return c * (1. + .4 * g.x);
}`;
const S=Stage({host,box,shapes,skin,words,fog:[8.8,15],deep:660,floor:{y:-2.02,z:-0.35,rx:1.9,rz:2.3},
  cam:{yaw:0.56,pitch:0.18,dist:8.4,wide:2.08,high:1.98,aim:[-0.16,-0.3,0],near:2,far:24,side:(w,h)=>w<620?[50,12,6,46]:[Math.min(64,h*0.12),12,14,12]},
  names:S=>{ if(tags) label(S); },
  update(S,dt,t){
    const near=k=>1-Math.pow(k,dt); turn4+=dt*(0.55+1.6*wait+0.5*core); spin+=dt*wait*1.1; let moving=false;
    if(run&&run.t<run.end){ run.t+=dt; moving=true; }
    for(let k=0;k<4;k++){ const open=run&&run.t>run.at[k]; light[k]+=((open?share(k):0)-light[k])*near(0.004); const flash=run&&run.t>run.at[k]?Math.exp(-(run.t-run.at[k])*2.4):0; lit[k]=flash; }
    core+=((run&&run.t>run.at[3]+0.25&&run.pick?1:0)-core)*near(0.01); win+=((run&&run.t>run.end-0.75&&run.pick?1:0)-win)*near(0.004); no+=(noTo-no)*near(0.02); shown=shown.map((v,i)=>v+(scores[i]-v)*near(0.01));
    if([0,1,2,3].some(k=>Math.abs(light[k]-(run&&run.t>run.at[k]?share(k):0))>0.002)||Math.abs(win-(run?.pick?1:0))>0.003) moving=true;
    /* gates */
    GATES.forEach(([R,z],k)=>{ const q=quat.axis(0,0,1,0.02*Math.sin(t*0.5+k)), dim=1-0.45*no*(run&&light[k]<0.03?1:0);
      S.metal("gate"+k,[0,0,z],{q,kind:1,glow:lit[k]*0.6+(S.over===k?0.25:0),lit:light[k],more:wait*(k===0?1:0.35),fade:dim});
      const n=12, dir=k%2?-1:1; for(let i=0;i<n;i++){ const a=i/n*TAU+dir*(t*0.09+spin*0.3); S.metal("block",[Math.cos(a)*(R+0.012),Math.sin(a)*(R+0.012),z],{q:quat.axis(0,0,1,a),s:[0.034,0.085/Math.sqrt(R),0.096],glow:lit[k]*0.4+(i%3?0.05:0.25+0.4*light[k]),fade:dim}); }
      /* a thin hoop floats before each gate and turns the other way */
      const m=[60,48,40,32][k], h=R+0.13, za=z+0.19+0.06*lit[k]; for(let i=0;i<m;i++){ const a=i/m*TAU-dir*(t*0.13+spin*0.5), b=a+TAU/m*(i%5===0?0.35:0.86); S.rod([Math.cos(a)*h,Math.sin(a)*h,za],[Math.cos(b)*h,Math.sin(b)*h,za],0.008,{glow:0.08+0.5*lit[k]+(i%5===0?0.5*light[k]+0.12:0),tone:0.9,fade:dim}); }
      if(light[k]>0.02) S.glow([0,0,z],R*1.5,0.05*light[k]+0.12*lit[k]); });
    /* each gate stands on two legs. Blades around its opening swing in when it tests the models, and a net of light spans it */
    const low=S.floor.y; GATES.forEach(([R,z],k)=>{ const legs=0.46, dim=1-0.45*no*(run&&light[k]<0.03?1:0); for(const x of [-1,1]){ const a=-Math.PI/2+x*legs, top=[Math.cos(a)*(R+0.02),Math.sin(a)*(R+0.02),z], foot=[x*(0.52+0.12*R),low+0.02,z]; if(top[1]-low>0.12) S.rod(foot,top,0.026,{glow:0.03+0.2*lit[k],fade:dim}); S.metal("block",[foot[0],low+0.035,z],{s:[0.1,0.032,0.1],glow:0.03+0.3*lit[k],fade:dim}); }
      const n=18, r=R-WIDE-0.01, swing=clamp(wait*(k===0?0.5:0.25)+lit[k]*1.4+0.12+0.06*Math.sin(t*0.8+k)); for(let i=0;i<n;i++){ const a=i/n*TAU-(k%2?-1:1)*(t*0.05+spin*0.25), q=a+Math.PI/2+0.2+0.75*swing, len=0.1*Math.sqrt(R); S.metal("blade",[Math.cos(a)*r+Math.cos(q)*len*0.9,Math.sin(a)*r+Math.sin(q)*len*0.9,z],{q:quat.axis(0,0,1,q),s:[len,0.022*Math.sqrt(R),0.009],glow:0.02+0.45*lit[k],fade:dim}); }
      const net=Math.max(lit[k],k===0?0.3*wait:0); if(net>0.03){ const m=[27,23,19,15][k], jump=Math.round(m*0.38); for(let i=0;i<m;i++){ const a=i/m*TAU+t*0.5, b=(i+jump)/m*TAU+t*0.5, o=R-WIDE; S.spark([Math.cos(a)*o,Math.sin(a)*o,z],[Math.cos(b)*o,Math.sin(b)*o,z],0.006,0.34*net); } } });
    /* a light runs down the middle of the table, under the gates */
    for(const x of [-0.3,0.3]) S.rod([x,low+0.02,-2.4],[x,low+0.02,1.72],0.012,{glow:0.06,flow:wait||(run&&run.t<run.end)?1.6:0.35}); for(let i=0;i<=22;i++) S.metal("block",[0,low+0.014,mix(-2.4,1.72,i/22)],{s:[0.36,0.01,0.02],glow:0.02+0.1*core});
    /* the funnel */
    for(const [g,a,b] of lines){ const [R,z]=GATES[g], [r,y]=GATES[g+1], busy=wait||(run&&run.t>run.at[g]&&run.t<run.at[g+1]+0.4)?1:0; S.rod([Math.cos(a)*(R-0.02),Math.sin(a)*(R-0.02),z+D],[Math.cos(b)*(r-0.02),Math.sin(b)*(r-0.02),y-D],0.009,{tone:0.9,glow:0.04+0.12*light[g+1],flow:busy?1.5:0}); }
    grains.forEach(m=>{ m.f+=dt*(0.05+0.035*m.c)*(1+3*wait+(run&&run.t<run.end?2.5:0)); if(m.f>1) m.f-=1; const s=m.f*5-0.9, p=path(m,Math.max(0,s)), q=path(m,Math.max(0,s-0.05-0.1*wait)); if(s<0){ p[2]+=s*1.3; q[2]+=(s-0.05)*1.3; } const e=smooth(0,0.12,m.f)*smooth(1,0.9,m.f); S.spark(q,p,0.0055+0.004*m.c,(0.16+0.4*m.c)*e*(1-0.7*no)); });
    /* the four-dimensional cube */
    const P=corners.map(four), glow=0.1+0.5*core; edges.forEach(([a,b])=>S.rod(P[a],P[b],0.0105,{glow:glow*0.55,tone:1})); P.forEach(p=>S.ball(p,0.027,glow*0.7,1)); S.glow(CORE,0.9,0.1+0.34*core+0.1*wait);
    /* three rings turn around the cube, and a stand holds them */
    const turn=[quat.mul(quat.axis(1,0.2,0,t*0.31+core*0.4),quat.axis(0,1,0,0.7)),quat.mul(quat.axis(0.2,1,0.1,-t*0.26),quat.axis(1,0,0,1.1)),quat.mul(quat.axis(0.1,0.3,1,t*0.22),quat.axis(1,0,0,1.5))]; turn.forEach((q,i)=>S.metal("orbit",CORE,{q,s:0.76+0.05*i,kind:2,lit:0.12+0.75*core+0.2*wait,seed:i*0.37,glow:0.04+0.12*core}));
    S.rod([CORE[0],low+0.02,CORE[2]],[CORE[0],CORE[1]-0.9,CORE[2]],0.03,{glow:0.05+0.3*core,flow:core>0.3?1.2:0}); S.ball([CORE[0],CORE[1]-0.89,CORE[2]],0.055,0.1+0.4*core); S.metal("orbit",[CORE[0],low+0.03,CORE[2]],{q:quat.axis(1,0,0,-Math.PI/2),s:0.34,kind:2,lit:0.2+0.6*core}); S.metal("orbit",[CORE[0],low+0.03,CORE[2]],{q:quat.axis(1,0,0,-Math.PI/2),s:0.24,kind:2,lit:0.1+0.5*core,seed:0.5});
    /* the models */
    balls.forEach((m,i)=>{
      const rest=home(m,t); let p=rest, tone=1.25, shine=0.1, fade=1, r=m.r, tail=null;
      if(run&&m.fate>=0){
        const go=(run.t-m.go)/m.pace, stop=m.fate, s=clamp(go,0,stop);   /* gates passed */
        if(go>0){
          p=path(m,s); const from=ease(go*2.2); if(from<1) p=p.map((v,k)=>mix(rest[k],v,from));
          if(go<stop) tail=path(m,Math.max(0,s-0.16));
          if(stop<4&&go>=stop){ const f=ease((go-stop)*1.5), [R,z]=GATES[Math.min(stop,3)], a=m.dock+0.02*Math.sin(t*0.5+stop), d=[Math.cos(a)*(R-0.085),Math.sin(a)*(R-0.085),z+D+r*0.8]; p=p.map((v,k)=>mix(v,d[k],f)); p[2]+=0.35*Math.sin(f*Math.PI); tone=mix(1.25,0.7,f); shine=mix(0.1,0.03,f); }
          else if(stop===4){ const f=ease((go-3.2)/0.8), a=m.a+t*0.55, tilt=m.c*2.6; const orbit=[CORE[0]+Math.cos(a)*0.78,CORE[1]+Math.sin(a)*0.78*Math.cos(tilt),CORE[2]+Math.sin(a)*0.78*Math.sin(tilt)*0.8]; p=p.map((v,k)=>mix(v,orbit[k],f)); shine=0.16*f; r*=1+0.35*f;
            if(m.pick){ const w=ease(win), q=four(shown.map(v=>clamp(v)*2-1)); p=p.map((v,k)=>mix(v,q[k],w)); shine=0.16*f+1.0*w; r=mix(r,0.062,w); if(w>0.05) S.glow(p,0.42,0.75*w); } }
          if(tail&&from>0.6) S.spark(tail,p,r*0.55,0.34);
        }
      } else if(wait){ const q=home(m,t-0.1/(0.3+wait)); S.spark([q[0]*0.995,q[1]*0.995,q[2]],p,r*0.5,0.16*wait); shine=0.1*wait; }
      S.ball(p,r,shine,tone*(1-0.3*no),fade);
    });
    /* four steps of light lead from the corner to the pick, one for each score */
    if(win>0.03){ const q=[-1,-1,-1,-1]; let a=four(q); for(let k=0;k<4;k++){ const f=clamp(win*4.4-k); if(f<=0) break; q[k]=-1+2*clamp(shown[k])*f; const b=four(q); S.rod(a,b,0.013,{glow:0.95,tone:0.3}); S.ball(b,0.017,0.9,0.3); a=b; } }
    /* names over the gates */
    if(tags) label(S);
    return moving||wait>0;
  }});
function label(S){
  const list=tags.gates, P=GATES.map(([R,z],k)=>{ const a=1.75-k*0.1, q=S.project([Math.cos(a)*(R+0.12),Math.sin(a)*(R+0.12),z]), s=S.size(list[k]), w=s[0]||90, h=s[1]||38; return [q[0]+(S.small?0:8),q[1]-h*0.5-3,w,h]; }), c=S.project([CORE[0],CORE[1]-SIZE*1.75,CORE[2]]), el=tags.core; if(el){ const s=S.size(el), h=s[1]||30; P.push([c[0],c[1]+h*0.5+4,s[0]||90,h]); }
  settle(P,S.room,2).forEach((p,i)=>S.put(list[i]||el,p[0],p[1]));
}
return Object.assign(S,{
  /* while the answer is on its way the models circle faster */
  waiting(on){ wait=on?1:0; if(on){ run=null; noTo=0; scores=[0.5,0.5,0.5,0.5]; } S.touch(); },
  /* counts: known, able, allowed, best. pick: whether one was chosen. scores: the four parts of its quality */
  play({counts,pick=true,quality=[0.5,0.5,0.5,0.5],seed=Math.random()*1000}){
    const c=counts.map(v=>Math.max(0,Math.round(v)||0)); for(let k=1;k<4;k++) c[k]=Math.min(c[k],c[k-1]); if(c[0]!==N) crowd(Math.max(1,c[0])); const n=balls.length, part=n/Math.max(1,c[0]);
    /* how many balls stop at each gate. With more models than balls, one ball stands for several */
    const pass=c.map((v,k)=>k?(v>0?Math.max(v<4?v:3,Math.round(v*part)):0):n); for(let k=1;k<4;k++) pass[k]=Math.min(pass[k],pass[k-1]);
    const order=balls.map((_,i)=>i).sort((a,b)=>hash(a+seed)-hash(b+seed)), docks=[0,0,0,0]; order.forEach((i,at)=>{ const m=balls[i]; m.fate=at<pass[3]?4:at<pass[2]?3:at<pass[1]?2:1; m.pick=pick&&at===0; m.go=0.75*hash(i*9.1+seed)*0.9; m.pace=0.36+0.05*m.c; });
    order.forEach(i=>{ const m=balls[i]; if(m.fate<4) docks[m.fate]++; }); const used=[0,0,0,0]; order.forEach(i=>{ const m=balls[i]; if(m.fate<4) m.dock=Math.PI/2+(used[m.fate]++/Math.max(1,docks[m.fate]))*TAU+0.11*m.fate; });
    scores=quality.map(v=>clamp(+v||0)); shown=[0.1,0.1,0.1,0.1]; run={t:0,count:c.map(v=>Math.max(v,0)),pick,at:[0.05,0.55,0.95,1.35],end:3.1}; noTo=pick?0:1; wait=0; S.ring(1); S.touch();
  },
  rest(n){ run=null; noTo=0; wait=0; if(n&&n!==N) crowd(n); S.touch(); }
});
}
