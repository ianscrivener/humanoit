import {Vector3,CatmullRomCurve3,CanvasTexture,RepeatWrapping,Texture} from 'three'
import {grid,mix,smooth,bell,settle,tape} from '../sand-finish.js'
import {bodyColliders} from '../cloth-contact.js'
import {waistHeight} from '../pattern-fit.js'

const {abs,cos,sin,PI,sqrt}=Math
// Let the inside of the thin shoulder binding sit closer than the main
// panels, which are fitted at 3.2 mm before the gathering pass.
export const clearance=.00125
const sectors=192
const jersey={roughness:.85,weaveTiling:17,weaveNormalStrength:.3,weaveContrast:.035}
export const regions={
  whole:{name:'Whole',fabric:'jersey',color:'#1b1d1d',fit:{ease:0,length:100},material:jersey},
  bodice:{name:'Bodice',fabric:'jersey',color:'#1d1f1f',material:jersey},
  skirt:{name:'Gathered skirt',fabric:'jersey',color:'#1b1d1d',material:jersey},
  trim:{name:'Elastic and binding',fabric:'jersey',color:'#1c1e1e',material:{roughness:.76}},
  straps:{name:'Shoulder straps',fabric:'woven',color:'#171619',material:{roughness:.73}},
  lace:{name:'Scalloped lace',fabric:'lace',color:'#100f11',material:{roughness:.86,laceDensity:.63,laceScale:76,opacity:1}}
}

// The binding returns around the shoulder as a narrow, flattened cord.
function strap(b,start,end,sign,mm,tree,arm,laceTop){
  const points=[start]
  for(const [w,h,z] of [[.627,255,89],[.623,291,57],[.603,317,24],[.57,324,-11],
    [.51,317,-52],[.49,289,-77],[.49,249,-85]]){
    points.push(new Vector3(sign*w*arm,b.waist+h*mm,z*mm))
  }
  points.push(end)
  const curve=new CatmullRomCurve3(points)
  const centers=curve.getSpacedPoints(76)
  const normal=new Vector3()
  for(const p of centers.slice(1,-1)){
    if(!tree.closest(p.x,p.y,p.z,.04,null))continue
    const distance=tree.dx*tree.nx+tree.dy*tree.ny+tree.dz*tree.nz
    const shift=mm*2.23-distance
    p.addScaledVector(normal.set(tree.nx,tree.ny,tree.nz),shift)
  }
  // Ease the last few millimetres into each seam, without a kink.
  for(const i of [1,2,3,centers.length-2,centers.length-3,centers.length-4]){
    const midpoint=centers[i-1].clone().lerp(centers[i+1],.5)
    centers[i].lerp(midpoint,.62)
  }
  // Catch the lace under the first part of the strap.
  for(let i=1;i<=4;i++)centers[i].lerp(start.clone().lerp(laceTop,i/4),.8)
  centers[5].lerp(centers[4].clone().lerp(centers[6],.5),.66)
  const frames=centers.map((p,i)=>{
    const d=(centers[i+1]||p).clone().sub(centers[i-1]||p).normalize()
    // Roll the flattened cross-section into the shoulder slope. A fixed
    // horizontal width would bury one edge at the shoulder crest.
    const n=new Vector3(1,0,0).cross(d)
    if(tree.closest(p.x,p.y,p.z,.024,null))n.set(tree.nx,tree.ny,tree.nz)
    const across=d.clone().cross(n).normalize()
    return {p,across,n:across.clone().cross(d)}
  })
  for(const [i,f] of frames.entries()){
    if(!i||i===frames.length-1)continue
    f.across.lerp(frames[i-1].across,.22).lerp(frames[i+1].across,.22).normalize()
    f.n.lerp(frames[i-1].n,.22).lerp(frames[i+1].n,.22).normalize()
  }
  const cord=grid(b,'straps',10,frames.length-1,(u,v,i,j)=>{
    const {p,across,n}=frames[j]
    return p.clone().addScaledVector(across,mm*3.08*cos(u*PI*2)).addScaledVector(n,-mm*.93*sin(u*PI*2))
  })
  // The shoulder's curvature changes the inner and outer radii.
  for(const row of cord)for(const v of row)b.uv[2*v.id+1]=row[0].v
}

// Narrow tucks leave the gathering tape in groups. Some end just below
// the seam, some fan out and become broad enough to hold the lower skirt
// away from the wearer. Angles at the waist, angles at the hem, fullness,
// length as a fraction of the skirt.
const tucks=[
  [-1.27,-1.14,.66,.38],[-1.02,-.96,.78,1],[-.89,-.77,.68,.38],
  [-.73,-.62,.89,1],[-.61,-.48,.7,.25],[-.51,-.455,.78,.57],
  [-.42,-.38,.61,.12],[-.33,-.28,1.18,1],[-.23,-.18,.6,.21],
  [-.129,-.08,.46,.34],[.01,.055,.86,.88],[.114,.105,.5,.17],
  [.22,.155,1.03,1],[.35,.31,.47,.69],[.46,.4,.61,.17],
  [.612,.49,.78,1],[.71,.65,.7,.23],[.92,.85,.68,.58],[1.24,1.11,.69,.44]
]
function fallingFold(a,v){
  const billow=sin(v*PI)
  const drift=.022*billow*sin(7*a+3.4*v+.9)+.012*sin(13*a-5*v)+.008*sin(5*a-8*v+.7)
  let d=0
  if(abs(a)<1.9)for(const [start,end,fullness,length] of tucks){
    const narrow=bell((start-.22)/.08)*bell((v-.54)/.24)
    const t=mix(start,end,v)+drift+.061*narrow-.017*bell((start+.33)/.08)
    const w=.032+.003*sin(33*start)+.101*smooth(v/.66)*fullness+.022*bell((v-.26)/.21)
    const twist=.37*sin(7*start+4.5*v)*smooth(v/.68)
    const dx=(a-t)/(w*(1+.14*sin(4*v+9*a)-.11*narrow))
    const x=dx*(1+twist*Math.tanh(dx))
    const curve=.37*bell((x-1.26)/.9)+.31*bell((x+1.39)/.86)-bell(x)
    const pull=length<1?1-smooth((v-.15*length)/length):1
    d+=pull*curve*fullness*(1+.12*narrow)*(1-.20*cos(21*start+3*v))*(4.27+9.34*smooth(v/.645))
  }
  d-=2.3*bell(v/.47)*bell((a-.038*v)/(.039+.03*v))
  const back=smooth((abs(a)-1.12)/.57)
  const wave=16*a+sin(6*a+.4)+v*(sin(4*a)+.91)+.58*cos(7*a)
  const roll=sin(wave)+.21*cos(2*wave+.5)+.43*sin(a*10+.2+v)
  const gathering=sin(37*a+1.52*cos(8*a)-.8+v*5*cos(a*13))+.61*sin(49*a-4*v)
  const drape=.52*sin(7*a+v*1.9)+.85*cos(4*a-1.7*v)
  // A little puckering where the seam was turned at the bottom.
  const hem=smooth((v-.68)/.32)*(.54*cos(64*v+17*a+sin(14*a))+.31*cos(81*v-24*a))
  const diagonal=bell((a-.55)/.14)*smooth((v-.58)/.32)*(.56*sin(55*v+29*a+.65*sin(15*a))+.29*sin(67*v-10*a))
  const bias=smooth((abs(a)-.84)/.28)*sin(PI*v)*(.81*sin(16*v+19*a)+.65*cos(28*v-21*a))
  return smooth(v/.035)*(mix(d,(2.9+3.8*v)*roll,back)+hem+bias+diagonal
    +bell(v/(.22+.06*sin(13*a)))*(1.05+.39*cos(16*a)+back*1.49)*gathering+(2.8+3.6*v)*drape)
}
// More courses at the two finished edges than on the floating panel.
const course=v=>v-.57*sin(2*PI*v)/(2*PI)

// Each column follows the same yarn from the binding to the edge.
// Measuring across every row separately would shear the grain at the
// neckline and at narrow folds where adjacent courses differ in length.
function grain(b,panel,across){
  const row=panel[across]
  for(const line of panel)for(const [i,v] of line.entries()){
    b.uv[2*v.id]=b.uv[2*row[i].id]
  }
}

// Elastic encased in a rounded band above the gathers. Each row marks
// a turn of the cloth, with contact confined to the two sewn edges.
const bandProfile=[[-3.85,-.85,.8],[-3.32,1.82,.39],[-2.04,2.83,.05],
  [.08,3.1,0],[2.16,2.87,.03],[3.19,1.68,.34],[3.66,-.85,.85]]
function gatheredSeam(b,top,skirt){
  const line=top[0]
  const profile=bandProfile
  const band=grid(b,'trim',line.length-1,profile.length-1,(u,v,i,j)=>{
    const [y,z]=profile[j]
    const {p,normal}=line[i]
    const out=new Vector3(normal.x,0,normal.z).normalize()
    const neighbor=(y<0?skirt:top)[2][i].p
    const slope=neighbor.clone().sub(p).dot(out)/Math.max(.001,abs(neighbor.y-p.y))
    const inset=Math.max(-.8,Math.min(.8,slope))*abs(y)*.001
    const q=p.clone().addScaledVector(out,z*.001+inset*smooth(abs(y)/4))
    q.y+=y*.001
    return q
  })
  grain(b,band,3)
  for(const [j,row] of band.entries())for(const v of row)b.occlusion[v.id]=profile[j][2]
}

// The returned hem is still folded with the skirt. Carry the panel shape
// and its local occlusion up to the two recessed needle tracks.
const returnProfile=[[-.22,-1.1,.68],[-.82,-.68,.55],[-.91,.08,.24],[-.49,.76,.05],
  [.28,.89,0],[.94,.74,.06],[6.88,.95,.015],[7.74,.21,.46],[8.51,.93,.015],
  [11.05,.76,.01],[11.79,.24,.39],[12.43,.81,.01],[12.81,-.4,.51]]
function hemReturn(b,skirt){
  const edge=skirt.at(-1)
  const profile=returnProfile
  const strip=grid(b,'trim',edge.length-1,profile.length-1,(u,v,i,j)=>{
    const [height,depth]=profile[j]
    const {p,normal}=edge[i]
    const rise=skirt.at(-5)[i].p.clone().sub(p).normalize()
    return p.clone().addScaledVector(rise,height*.001).addScaledVector(normal,depth*.001)
  })
  grain(b,strip,4)
  for(const [j,row] of strip.entries())for(const [i,v] of row.entries()){
    // Place the return above the other bindings in UV space. Keep each
    // needle track at the same distance along the turned profile.
    b.uv[2*v.id+1]=.019+row[0].v
    const fold=b.occlusion[edge[i].id]
    b.occlusion[v.id]=mix(fold,1,profile[j][2])
  }
}

// Work in millimetres relative to the wearer's waist. Both panels share
// their gathered seam. The skirt then hangs free of the natural waist.
export function cut(b,body,frame,item){
  const joint=(name,k)=>frame.joints[body.jointNames.indexOf(name)*3+k]
  const mm=(joint('neck_01',1)-b.waist)/329
  const width=joint('thigh_l',0)/(86.4*mm)
  const {ease,length}=item.regions.whole.fit
  const tree=bodyColliders(body,frame)[0].tree
  const n=sectors,peak=24,bustRows=32
  const point=(x,y,z)=>new Vector3(x*mm,b.waist+y*mm,z*mm)
  const top=grid(b,'bodice',n,bustRows,(u,v,i)=>{
    // Carry each column diagonally along a gather, so the pinched parts
    // follow the yarn instead of walking across the mesh in little steps.
    const base=(u-.5)*2*PI
    const a=base+.242*v*bell(v/.57)*sin(2*base)*(1-smooth((v-.57)/.43))
    const s=sin(a),c=cos(a),front=c>0
    const k=abs(i-n/2)/peak
    const heart=133+77*k-3.2*sin(2*PI*k)+8.5*bell((k-.33)/.16)
    const armhole=14*bell((k-1.68)/.404)*smooth((k-1)/.31)
    const neckline=k<1?heart:armhole+(front?210-61*sin((k-1)*PI/2):149+23*c*c)
    // Give the last course room to turn at the acute V after settling.
    const row=v-(1-v)*smooth((v-.68)/.32)*smooth(1-k/.56)
    const h=mix(64+21*Math.max(0,c)**3,neckline,row)
    const rise=smooth((h-76)/93)
    const span=125+15*rise+ease*.34+7.25*bell((k-1.8)/.32)*smooth(v)
    const mid=48-18*rise
    const depth=front?142+28*bell((h-148)/50)-37*smooth((h-163)/58):-54-26*rise
    const flat=front?2.55+1.25*rise:2.85
    const z=mix(mid,depth+ease*.28*(front?1:-1),sqrt(Math.max(0,1-abs(s)**flat)))
    return point(s*span,h,z)
  })
  // Let the back neckline and the underarm binding hug the torso. Keep
  // the front free to bridge the hollow behind the centre of the V.
  top.fitWeight=(u,v)=>smooth((v-.58)/.42)*smooth((abs(u-.5)-.212)/.08)*.82
  top.fold=(u,v)=>{
    const a=PI*2*(u-.5)
    // Tension pulls upward and outward from the central gathering.
    const t=a-.09*v*sin(2*a)+.013*sin(8*a)+.005*cos(11*a)+.019*sin(3*a-1.5*v)
    const phase=46*t+.72+.49*sin(16*t)+.38*cos(27*t)
    const depth=(2.92+.57*sin(9*t)+.45*cos(13*t)+.27*sin(23*t))*(1-.42*bell(t/.23))
    const ripple=sin(phase)+.19*sin(17*a+2*v)
      +.12*sin(53*a+sin(6*a)-v*10*sin(3*a))*bell(v/.227)
    return smooth(v/.084)*bell(v/(.364+.069*sin(11*t)+.043*cos(21*t)))*depth*ripple
  }
  const skirt=grid(b,'skirt',n,58,(u,t,i)=>{
    const a=(u-.5)*2*PI,s=sin(a),c=cos(a),v=course(t)
    const seam=top[0][i].p
    const drop=460*(1+.005*(length-100))
    const hem=79-drop+20*s**8+1.32*cos(12*a)+.52*cos(18*a+2)
      +2.8*bell((a-.31)/.15)+3.6*bell((a+.59)/.095)-2*bell((a+.2)/.12)
    const h=mix(seam.y,b.waist+hem*mm,v)
    const span=(226+3.75*smooth((v-.7)/.25)+ease*.6)*width
    const x=mix(seam.x,mm*s*span,v)
    const rear=smooth(-c/.9)
    const side=smooth(s*s)
    const bulge=7.4*sin(v*PI)**2*smooth((c-.55)/.45)
    const z=mix(seam.z,mm*(24+c*161),v)+mm*(bulge-(10*rear+15*side+6*side*smooth(c/.32))*sin(v*PI))
      +mm*11*smooth((v-.47)/.53)*smooth((abs(c)-.56)/.44)
    return new Vector3(x,h,z)
  },true)
  skirt.fold=(u,v)=>fallingFold(PI*2*(u-.5),course(v))
  settle(b,[top,skirt],tree,.0032)
  for(const panel of [skirt,top])for(const [j,row] of panel.entries())for(const v of row){
    const contact=.33*bell(j/1.52)
    // Narrow, angled tucks cross several mesh courses. The local horizon
    // alone can miss the trough between columns, so account for depth too.
    let shade=b.occlusion[v.id]
    if(panel===top)shade=.36*shade+.385*smooth(-v.node.fold/3.56)
    b.occlusion[v.id]=Math.min(1,shade*(1.57+1.14*smooth(shade/.63))+contact)
  }
  grain(b,top,14)
  grain(b,skirt,30)
  gatheredSeam(b,top,skirt)
  hemReturn(b,skirt)
  const edge=top.at(-1)
  const facing=edge.map(({p,normal},i)=>({
    p:p.clone().lerp(top[bustRows-1][i].p,.45),normal
  }))
  tape(b,'trim',facing,3.64,-1,false,.1)
  for(const side of [-1,1]){
    const index=n/2+side*peak
    // The floral edge rises above the V and wraps around the side.
    const lacePoint=(u,v)=>{
      const k=44*u,j=Math.floor(k)
      const l=edge[n/2+side*j],r=edge[n/2+side*(j+1)]
      const p=l.p.clone().lerp(r.p,k-j)
      const normal=l.normal.clone().lerp(r.normal,k-j).normalize()
      const arch=PI*12*(u-.048*sin(PI*u))+.21*sin(PI*18*u)
      const fade=smooth((k-peak)/20)
      const height=(19.3+6*bell(k/5)-5.63*cos(arch)+.28*sin(11*arch)+.2*sin(8*arch))*(1-.82*fade)
      p.y+=mm*(v*height-1.3-2.1*fade)
      p.z-=mm*(7.1+3.15*bell((k-peak+1)/6.5))*v*smooth((k-9)/15)*(1-fade)
      return p.addScaledVector(normal,mm*(.86-1.8*fade))
    }
    const laceTop=lacePoint(peak/44,1)
    strap(b,edge[index].p,edge[n/2+side*(n/2-19)].p,side,mm,tree,joint('upperarm_l',0),laceTop)
    const lace=grid(b,'lace',168,6,lacePoint,side<0)
    // Align each lace repeat with the sewn scallop, all the way around
    // the taper. Retain metres for the editor's fabric scale control.
    for(const [j,row] of lace.entries())for(const [i,v] of row.entries()){
      const t=i/168
      b.uv[2*v.id]=6*(t-.048*sin(PI*t))*.041
      b.uv[2*v.id+1]=j/6*.018
    }
    // A fine picot edging follows a smoothed path over the strap bend.
    const rib=lace.at(-1)
    const rim=rib.map(({p},i)=>{
      const k=n/2+side*Math.round(i*44/168)
      const local=(rib[i-1]??rib[i]).p.clone().lerp((rib[i+1]??rib[i]).p,.5)
      return {p:p.clone().lerp(local,.65),normal:edge[k].normal}
    })
    tape(b,'trim',rim,.95,-side,false)
  }
}

// Crepe yarn has alternating high twist, with small clumps along the
// grain and a diffuse, uneven nap. Use physical distances on each panel.
const crepeGLSL=/* glsl */`
float crepeNoise(vec2 p){
  vec2 t=fract(p), cell=floor(p);
  t=t*t*(3.-2.*t);
  return mix(mix(clothRandom(cell),clothRandom(cell+vec2(1,0)),t.x),
             mix(clothRandom(cell+vec2(0,1)),clothRandom(cell+1.),t.x),t.y)-.5;
}
`
const crepeSurface=/* glsl */`
  if(g_kind==FAB_JERSEY){
    vec2 q=clothUV*(g_weaveTiling/17.);
    float nap=crepeNoise(q*vec2(201.,145.))*clothResolved(q*131.);
    float tuft=crepeNoise(q*vec2(384.,540.))*clothResolved(q*244.);
    float lint=crepeNoise(q*vec2(1010.,1297.))*clothResolved(q*375.);
    float slub=crepeNoise(q*vec2(1880.,2280.))*clothResolved(q*907.);
    float grain=.26*nap+.57*tuft+.62*lint+.39*slub;
    if(!g_colorMapSet)diffuseColor.rgb*=1.+grain*min(1.5,g_weaveContrast/.035);
    if(!g_roughnessMapSet)roughnessFactor+=.29*grain;
    if(!g_normalMapSet&&!g_weaveNormalMapSet)
      slope+=vec2(nap*.1+tuft*.18+slub*.12,lint*.15-.14*tuft);
  }
`
// A double line of lockstitch. Sample it in the unrotated pattern so
// turning the weave in the editor leaves the seams on the garment.
const topStitch=/* glsl */`
  if(g_kind==FAB_JERSEY){
    vec2 mm=vFabricUV*1000.;
    float row=mm.y-(mm.y<32.?29.83:34.34);
    float aa=max(.12,.57*fwidth(mm.y));
    float seam=1.-smoothstep(.22,.22+aa,abs(row));
    float turn=6.28318*(mm.x/3.16+.27*step(32.,mm.y));
    float thread=seam*(.45+.55*cos(turn)*clothResolved(vFabricUV*316.));
    if(!g_colorMapSet)diffuseColor.rgb*=1.+thread*.96;
    if(!g_roughnessMapSet)roughnessFactor-=thread*.116;
    if(!g_normalMapSet&&!g_weaveNormalMapSet)slope+=thread*vec2(.19*sin(turn),.35*clamp(row*3.,-1.,1.));
  }
`
// Two embroidered scallop rows over a fine diamond net. Draw only the
// yarn coverage so the dye, transparency and lighting remain editable.
let lace,placeholder,users=0
function laceMap(){
  const canvas=document.createElement('canvas')
  canvas.width=384
  canvas.height=288
  const g=canvas.getContext('2d')
  g.scale(16,16)
  g.strokeStyle='white'
  g.lineCap=g.lineJoin='round'
  const stitch=(width,path)=>{
    g.lineWidth=width
    g.stroke(new Path2D(path))
  }
  for(let i=-20;i<=44;i+=2){
    stitch(.167,'M'+i+' 0l18 18M'+i+' 0l-18 18')
  }
  for(const dx of [-24,0,24]){
    g.save()
    g.translate(dx,0)
    for(let i=0;i<12;i++)stitch(.51,'M'+(i*2)+' 0q1 3 2 0')
    stitch(.71,'M0 1Q12 2 24 1M0 17H24')
    stitch(1.42,'M0 3Q12 1 24 3M0 9Q12 3 24 9')
    stitch(.56,'M0 5Q12 1.9 24 5M0 11Q12 5 24 11')
    for(let i=0;i<12;i++){
      const h=4+1.34*Math.cos(i*PI/6)
      stitch(.54,'M'+(i*2)+' '+h+'q1 -1 2 0')
    }
    stitch(.92,'M0 15C4 15 3 10 5 11S7 17 12 15S17 10 19 11S20 15 24 15')
    for(const i of [0,12]){
      g.save()
      g.translate(i,i?11.4:12.4)
      for(let j=0;j<6;j++){
        stitch(.65,'M0 0C3 -4 7 -.3 3 .7L0 0')
        stitch(.33,'M1 0L3.5 -.8')
        g.rotate(PI/3)
      }
      g.restore()
    }
    g.restore()
  }
  const map=new CanvasTexture(canvas)
  map.wrapS=map.wrapT=RepeatWrapping
  map.repeat.set(1/.041,1/.018)
  map.anisotropy=4
  return map
}
function laceFinish(material,precompile){
  if(precompile)material.map=placeholder??=new Texture()
  else{
    material.map=lace??=laceMap()
    users++
    const release=()=>{
      material.removeEventListener('dispose',release)
      if(!--users){lace.dispose();lace=null}
    }
    material.addEventListener('dispose',release)
  }
  material.alphaTest=.48
  const compile=material.onBeforeCompile
  material.customProgramCacheKey=()=>'slip-lace-v10'
  material.onBeforeCompile=(shader,renderer)=>{
    compile.call(material,shader,renderer)
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <map_fragment>','')
      .replace('#include <alphatest_fragment>','')
      .replace('if(g_kind==FAB_LACE)diffuseColor.a*=clothLace(clothUV);',`
        if(g_kind==FAB_LACE){
          vec2 uv=clothUV*(g_laceScale/76.)/vec2(.041,.018);
          float yarn=texture2D(map,uv).a;
          diffuseColor.a*=pow(yarn,exp2(1.-2.*g_laceDensity));
          if(!g_normalMapSet){
            vec2 delta=vec2(.005,0.);
            slope+=.23*vec2(texture2D(map,uv-delta).a-texture2D(map,uv+delta).a,
              texture2D(map,uv-delta.yx).a-texture2D(map,uv+delta.yx).a);
          }
        }
      `)
      .replace('#include <lights_physical_fragment>',`
        #include <lights_physical_fragment>
        if(g_kind==FAB_LACE){material.specularColor*=.24;material.specularF90*=.08;}
      `)
  }
}

export function finish(material,region,{precompile}={}){
  if(region==='lace'&&typeof document!=='undefined')return laceFinish(material,precompile)
  if(regions[region]?.fabric!=='jersey')return
  const compile=material.onBeforeCompile
  const cloth=crepeSurface+(region==='trim'?topStitch:'')
  material.customProgramCacheKey=()=>region==='trim'?'slip-trim-v9':'slip-crepe-v8'
  material.onBeforeCompile=(shader,renderer)=>{
    compile.call(material,shader,renderer)
    const normal='normal=clothUnit(yarnBasis*vec3(slope*g_normalStrength,1.));'
    shader.fragmentShader=shader.fragmentShader
      .replace('void main() {',crepeGLSL+'\nvoid main() {')
      .replace(normal,cloth+'\n'+normal)
      .replace('#include <opaque_fragment>',`
        // Repeated scattering in tight folds of dark crepe.
        if(g_diagnostic==0&&g_kind==FAB_JERSEY)
          outgoingLight=(outgoingLight+1.12*reflectedLight.indirectDiffuse-
            .31*(reflectedLight.directDiffuse+reflectedLight.directSpecular))*(1.-.42*pow(max(vOcclusion,0.),2.));
        #include <opaque_fragment>
      `)
      .replace('#include <lights_physical_fragment>',`
        #include <lights_physical_fragment>
        if(g_kind==FAB_JERSEY){material.specularColor*=.226; material.specularF90*=.12;}
      `)
  }
}

// Reuse the two displacement buffers over a sequence of poses.
const poseBuffers=new WeakMap()
const facingAt=Float32Array.from({length:sectors+1},(_,i)=>(1-cos(2*PI*i/sectors))*.5)

// The hanging courses span both thighs. Smooth only their deformation
// around the body so a step cannot pull the centre fold toward just one
// leg. The same weights move the rolled hem.
export function pose(cut,ref,frame,body,p){
  const rest=cut.positions,waist=waistHeight(ref)
  const first=cut.regions.indexOf('skirt'),trim=cut.regions.indexOf('trim')
  const columns=sectors+1,hem=trim+bandProfile.length*columns
  const j=frame.joints
  const joint=name=>3*body.jointNames.indexOf(name)
  const hip=joint('pelvis'),l=joint('thigh_l'),r=joint('thigh_r')
  const scale=(ref.joints[joint('neck_01')+1]-waist)/.329
  const x=j[l]-j[r],z=j[l+2]-j[r+2],span=Math.hypot(x,z)||1
  const ux=x/span,uz=z/span
  // When both knees bend forward, carry the front over both thighs and
  // let the rear hang from the seat instead of following either knee.
  const knee=(k,h)=>((j[k+2]-j[h+2])*ux-(j[k]-j[h])*uz)/scale
  const kl=joint('calf_l'),kr=joint('calf_r')
  const flex=smooth((Math.min(knee(kl,l),knee(kr,r))-.09)/.21)
  const seated=flex*smooth((.20-Math.max(j[l+1]-j[kl+1],j[r+1]-j[kr+1])/scale)/.158)
  const sweep=.5*((j[kl]+j[kr]-j[l]-j[r])*ux+(j[kl+2]+j[kr+2]-j[l+2]-j[r+2])*uz)
  const center=3*(trim-columns+sectors/2)
  const extraLength=smooth(((waist-rest[center+1])/scale-.39)/.18)
  const spanCount=18
  const arms=[-1,1].map(sign=>{
    const part=name=>joint(name+(sign>0?'_l':'_r'))
    const hand=part('hand'),tip=part('middle_03'),elbow=part('lowerarm')
    if(Math.min(hand,tip,elbow)<0)return
    const side=sign*((j[hand]-j[hip])*ux+(j[hand+2]-j[hip+2])*uz)/scale
    const weight=smooth((.367-side)/.102)*smooth((side-.10)/.08)*smooth((j[elbow+1]-j[hand+1])/(scale*.16))
    return weight?{sign,hand,tip,elbow,weight}:undefined
  })
  // Work in the wearer's heading, so turning as a whole doesn't change
  // the drape. Two box filters give a triangular falloff around each ring.
  const heading=(k,t)=>t===0?ux*rest[k]-uz*rest[k+2]:t===1?rest[k+1]:uz*rest[k]+ux*rest[k+2]
  const h=ref.joints
  const headingHip=[ux*h[hip]-uz*h[hip+2],h[hip+1],uz*h[hip]+ux*h[hip+2]]
  if(!poseBuffers.has(rest))poseBuffers.set(rest,{
    deltas:new Float32Array((trim-first)*3),
    scratch:new Float32Array(sectors)
  })
  const {deltas,scratch}=poseBuffers.get(rest)
  for(let row=first;row<trim;row+=columns){
    for(let t=0;t<3;t++){
      const offset=(row-first)*3+t
      const at=i=>{
        const k=(row+i)*3
        return p[k+t]-heading(k,t)
      }
      let total=0
      for(let i=sectors-spanCount;i<sectors;i++)total+=at(i)
      for(let i=0;i<sectors;i++){
        total+=at(i)-at((i+sectors-spanCount)%sectors)
        scratch[i]=total/spanCount
      }
      total=0
      for(let i=0;i<spanCount;i++)total+=scratch[i]
      for(let i=0;i<=sectors;i++){
        deltas[offset+i*3]=total/spanCount
        total+=scratch[(i+spanCount)%sectors]-scratch[i%sectors]
      }
    }
  }
  const release=row=>{
    const high=trim-columns
    const offset=u=>3*(Math.max(first,Math.min(high,Math.min(row,high)+columns*u))-first)
    const mid=offset(0),m1=offset(-1),p1=offset(1),m2=offset(-2),p2=offset(2),m3=offset(-3),p3=offset(3)
    for(let i=0;i<=sectors;i++){
      const k=3*(row+i)
      const depth=(waist-rest[k+1])/scale
      const facing=facingAt[i]
      const drop=smooth((depth-.025+.075*flex*facing)/(.225-flex*.07))
      if(!drop)continue
      const carry=flex*smooth((depth-.03+.068*facing)/.16)
      let up=0,forward=0,wide=0
      if(carry){
        // Let the front fold gently at the hip, then follow the thighs.
        const amount=smooth((depth+.014*facing)/.38)
        const bend=bell((depth-.104)/.092)*scale*facing
        const lift=amount*scale
        up=lift*facing*(.117+.072*(1-facing))-.023*bend
        forward=lift*(.038+.126*facing)+.042*bend
        // On a long, close cut the upper thigh still needs room to
        // swing outward before the wider courses reach the knee.
        const side=2*sqrt(facing*(1-facing))
        const width=side*scale*Math.min(.223,.143+.218*depth)
        const sign=Math.sign(i-sectors/2)
        const room=sign*Math.max(0,width-abs(rest[k]))*smooth((depth-.05)/.13)
        const slack=extraLength*scale*bell((depth-.185)/.094)
        wide=rest[k]*amount*.172+room*(1+.2*amount)+sign*side*slack*.014
        forward-=slack*.026*smooth((.30-facing)/.26)
        if(seated){
          // A level lap takes the front over the knees. The back rolls
          // beneath the wearer through a quarter-circle at the seat.
          const lap=seated*smooth((facing-.27)/.57)*Math.min(1.56,Math.pow(Math.max(depth,0)/.38,2.08))
          const rear=scale*seated*(1-smooth((facing-.12)/.39))
          const under=Math.min(.393,Math.max(0,depth-.22))
          const radius=.08,turn=Math.min(PI/2,under/radius)
          const span=Math.hypot(rest[k]/(.16*scale),(rest[k+2]-ref.joints[hip+2])/(.127*scale))
          const support=seated*smooth((1.17-span)/.22)*bell((depth-.204)/.086)*smooth((.48-facing)/.30)
          up+=rear*(under-radius*sin(turn))+lap*scale*.141
          forward+=rear*(radius*(1-cos(turn))+under-radius*turn)+lap*scale*.037-.017*support*scale
          wide+=seated*amount*((.3+.48*facing)*sweep-.14*rest[k])+.145*rest[k]*support
        }
        // Longer cuts also have to clear the front and outside of each knee.
        const extension=smooth((depth-.387)/.176)
        const across=smooth((facing-.48)/.27)
        const front=scale*extension*across
        up+=extraLength*scale*(1-seated)*.014*bell((depth-.426)/.096)*across
        up+=front*(.092-.019*seated)
        forward+=front*.149
        wide+=rest[k]*extension*.285*(1-.42*seated)*smooth((facing-.19)/.33)
      }
      for(let t=0;t<3;t++){
        const q=3*i+t
        const drift=4*deltas[mid+q]+3*(deltas[m1+q]+deltas[p1+q])
          +2*(deltas[m2+q]+deltas[p2+q])+deltas[m3+q]+deltas[p3+q]
        const carried=j[hip+t]-headingHip[t]+(t===0?ux*wide-uz*forward:t===1?up:uz*wide+ux*forward)
        p[k+t]=mix(p[k+t],heading(k,t)+mix(drift/16,carried,carry),drop)
      }
      // Compress the side panel smoothly under a passing palm before
      // contact projection, keeping the fabric out of the finger gaps.
      const arm=arms[rest[k]<0?0:1]
      if(!arm)continue
      const {sign,hand,tip,elbow,weight}=arm
      const dy=(p[k+1]-j[hand+1])/scale
      const to=dy>0?elbow:tip
      const t=smooth(abs(dy)/Math.max(.04,abs(j[to+1]-j[hand+1])/scale))
      const hx=mix(j[hand],j[to],t),hz=mix(j[hand+2],j[to+2],t)
      const dz=abs((p[k+2]-hz)*ux-(p[k]-hx)*uz)/scale
      const press=weight*smooth((.205-dz)/.13)*smooth((.302-abs(dy))/.092)
      const limit=Math.max(.168,sign*((hx-j[hip])*ux+(hz-j[hip+2])*uz)/scale-.047)
      const over=sign*((p[k]-j[hip])*ux+(p[k+2]-j[hip+2])*uz)/scale-limit+.041
      if(over<=0)continue
      const shift=sign*scale*press*.53*(over<.03?over*over/.06:over-.015)
      p[k]-=shift*ux
      p[k+2]-=shift*uz
    }
  }
  for(let row=first;row<trim;row+=columns)release(row)
  for(let n=0;n<returnProfile.length;n++)release(hem+n*columns)
}
