// The flower of armor under the scale. It lies open when off, rises petal by petal when you connect
// and holds the scale while you're protected. Light runs down its veins, faster with more traffic.
import { NOISE, PROJ, TONE } from "./gl.js";

/** Returns what draws it. Call it after the scale, so the hidden part of the petals costs nothing. `env` is the light the scale reflects. */
export function makeFlower({ G, S, ENV, lerp, clamp, smooth }) {
  const gl = G.gl;
  const PU = 8, PW = 18, pm = [];
  { const P = (i, j) => [i / PU * 2 - 1, j / PW]; for (let j = 0; j < PW; j++) for (let i = 0; i < PU; i++) pm.push(...P(i, j), ...P(i, j + 1), ...P(i + 1, j), ...P(i + 1, j), ...P(i, j + 1), ...P(i + 1, j + 1)); }
  const pMesh = G.buf(new Float32Array(pm)), pN = pm.length / 2;
  // pA: angle, length, width, height above the floor. pB: lean at the root, bend, colour on, own number.
  const petal = G.prog(PROJ + `in vec2 aV;in vec4 pA,pB;uniform float uFl,uPit;out vec3 vN,vW;out vec2 vU;out vec4 vK;
vec3 at(float u,float v){float a=pB.x+pB.y*v*v,L=pA.y;float s=0.,c=0.;for(int i=0;i<6;i++){float w=v*(float(i)+.5)/6.;float b=pB.x+pB.y*w*w*1.6;c+=cos(b);s+=sin(b);}float r=.03+L*v*c/6.,y=L*v*s/6.;float wd=pA.z*pow(sin(3.1416*min(1.,.1+.9*pow(v,.82))),.8);float cup=u*u*wd*.5*(.35+v);vec2 up=vec2(-sin(a),cos(a));r+=up.x*cup;y+=up.y*cup;return vec3(u*wd,y+pA.w,r);}
void main(){float u=aV.x,v=aV.y;vec3 p=at(u,v),du=at(u+.02,v)-at(u-.02,v),dv=at(u,min(1.,v+.02))-at(u,max(0.,v-.02));if(v>.985)du=vec3(.01,0.,0.);vec3 n=normalize(cross(dv,du));float c=cos(pA.x),s=sin(pA.x),cp=cos(uPit),sp=sin(uPit);
mat3 R=mat3(c,0.,-s,0.,1.,0.,s,0.,c),T=mat3(1.,0.,0.,0.,cp,sp,0.,-sp,cp);vN=T*R*n;vW=T*(R*p)+vec3(0.,uFl,0.);vU=aV;vK=vec4(pB.zw,pA.y,0.);gl_Position=proj(vW);}`,
  NOISE + TONE + ENV + `in vec3 vN,vW;in vec2 vU;in vec4 vK;out vec4 o;uniform vec3 uA,uB,uE,uG;uniform float uT,uOn,uTr,uBad,uHot,uGo;void main(){vec3 n=normalize(vN),vd=normalize(vec3(-vW.xy*.1,1.));bool under=dot(n,vd)<0.;if(under)n=-n;float u=vU.x,v=vU.y,on=vK.x,id=vK.y,au=abs(u);
float rib=sin((u*(1.3-.5*v))*26.)*.5+.5;n=normalize(n+vec3((rib-.5)*.12*sign(u),0.,0.));float nv=max(dot(n,vd),0.),fr=pow(1.-nv,3.),dif=max(dot(n,normalize(vec3(-.35+uL.x,.8,.7))),0.);
vec3 live=mix(mix(uB,uG,.25),mix(uA,uE,.25),smoothstep(.3,1.05,v+.12*rib*v+.1*au)),dull=mix(vec3(.06,.052,.07),vec3(.1,.085,.11),id)+live*.02;vec3 b=mix(dull,live*.7,on);
vec3 r=reflect(-vd,n),e=env(r);vec3 c=b*(.07+.62*dif)+e*mix(b*.9+.01,vec3(.25),fr*.5)*mix(.16,.24,on);c*=mix(.25,1.,smoothstep(.0,.55,v));
float ed=smoothstep(.8,.97,max(au,v)),vein=exp(-u*u*260.)+.5*exp(-pow(abs(fract((v*1.1-au*.55)*6.)-.5)*9.,2.))*smoothstep(.9,.2,au)*smoothstep(.02,.2,au);
// light runs down the veins and into the scale: more of it when more goes through
float run=pow(.5+.5*sin(v*7.+au*2.+uGo*5.+id*6.283),mix(9.,2.5,uTr));vec3 lc=mix(uE,uA+.1,.4);
c+=live*ed*on*(.3+.5*dif);c+=lc*vein*on*(1.-uBad)*(.16+(.6+1.5*uTr)*run)*smoothstep(1.,.75,v);
c+=vec3(1.,.2,.03)*(1.-uOn)*uHot*(1.-uBad)*(under?.3:1.)*(pow(1.-v,2.2)*.7+vein*.16*(.6+.4*sin(uT*1.1+id*9.))*(1.-v));c+=vec3(1.,.04,.02)*uBad*(ed*.28+vein*.3*(.5+.5*sin(uT*7.+id*30.)));
c+=live*on*(.05+.06*v)*(1.-uBad);c*=under?.85:1.;c*=.7+.3*smoothstep(-2.,-.5,vW.y);float lm=dot(c,vec3(.25,.6,.15));c=max(mix(vec3(lm),c,1.3),0.);o=vec4(tone(c),1.);}`);
  const RING = [[7, 1.12, 0.37, 0.03, 0.0], [8, 1.36, 0.42, 0.015, 0.4], [9, 1.56, 0.44, 0, 0.1]];
  const petals = RING.flatMap(([n, len, wd, y, off], ring) => Array.from({ length: n }, (_, i) => {
    const a = (i + off) / n * 6.28318, d = ((i * 5 + ring * 3) % n) / n;
    return { a, len, wd, y, ring, k: 0, v: 0, front: Math.max(0, Math.cos(a)), side: Math.abs(Math.sin(a)), turn: (ring + d) / 3, n: (i * 0.618 + ring * 0.37) % 1 };
  })), pd = new Float32Array(petals.length * 8), pBuf = G.buf(pd, true);
  let flow = 0;
  return (u, dt) => {
    flow += dt * (0.35 + 1.7 * u.uTr); // the light in the veins runs faster when more goes through
    petals.forEach((q, i) => {
      const to = S.mode === "on" ? 1 : S.mode === "connecting" ? smooth((S.p * 1.25 - q.turn) * 6) : S.mode === "lost" ? 0.4 + 0.1 * q.n : 0;
      q.v += ((to - q.k) * 46 - q.v * 10.5) * dt; q.k += q.v * dt;
      const k = q.k, low = 1 - 0.5 * q.front, slack = S.mode === "off" ? q.n * 0.05 : 0;
      // flat on the floor with the tips curled up; then cupped, lower in front so the scale stays in sight
      const root = lerp(0.02 + slack, [0.32, 0.16, 0.02][q.ring] * low, k), bend = lerp(0.12 + 0.16 * q.n, [1.02, 0.92, 0.66][q.ring] * low, k);
      pd.set([q.a, q.len * lerp(1, 0.93, k), q.wd, q.y, root, bend, clamp(k * 1.1 * (S.mode === "lost" ? 0.35 : 1)), q.n], i * 8);
    });
    G.put(pBuf, pd);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    petal.use({ ...u, uPit: 0.2, uGo: flow });
    G.attr(petal, pMesh, [["aV", 2]], 2);
    G.attr(petal, pBuf, [["pA", 4], ["pB", 4]], 8, true);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, pN, petals.length);
    for (const a of ["pA", "pB"]) gl.vertexAttribDivisor(petal.at(a), 0);
  };
}
