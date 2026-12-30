import {ClampToEdgeWrapping} from 'three'
import {topology} from '../math/mesh.js'
import {creaseNormals} from './ease.js'
import {min,max,sin,cos,abs,atan2,clamp,bell,smooth,mix,createGeometry,weights,finish,textile,texture,mode,draw,release,colors,tint} from './core.js'

const hems=[0,.0016,.003,.0045,.007,.011,.021,.026,.0276,.029,.031,.035,.044,.058,.076,.1,2]
function fabricPoint(outer,x,y,z,length){
  const X=abs(x)
  if(outer){
    const cuff=.525*(.471-X)+.606*(y-.989)+.597*(.146-z)-.021
    const waist=y-1.099+.24*smooth(.17,.26,X)-.007*cos(x*22)
    const neck=1.449-y-.053*smooth(.001,.086,z)+.12*smooth(.052,.157,X)
    const d=min(cuff,neck,waist)
    const side=smooth(.158,.24,X)
    const u=max(X,.68*max(0,-z))/.57
    return {d,edge:d===neck?2:d===cuff?1:0,u,v:(y-.81)/.74,x,y,z,side}
  }
  const ankle=.126-.034*length+.091*max(0,-length)
  const top=1.065+.006*smooth(.025,.15,X)
  const d=X>.226?-1:min(top-y,y-ankle)
  const side=smooth(.044,.118,X)
  const axis=.135-.042*smooth(.12,.78,y)-.086*smooth(.74,.88,y)
  const front=.013+.023*smooth(.55,.80,y)-.022*bell((y-.28)/.13)
  const angle=abs(atan2(z-front,X-axis))
  const u=angle/Math.PI,v=(y-ankle)/(top-ankle)
  return {d,edge:y<(ankle+top)*.5?1:2,u,v,x,y,z,side}
}

// Intersect the pattern with the neutral skin triangles. Even a narrow seam
// or folded lip gets a continuous ring of its own, independent of mesh density.
function cut(body,outer,length){
  const {anchor:p,triangles:tri}=body,n=p.length/3
  const points=new Array(n),vertices=[],index=[],cache=new Map()
  for(let i=0;i<n;i++){
    const v=points[i]=fabricPoint(outer,p[i*3],p[i*3+1],p[i*3+2],length)
    // Snap cuts close to an existing edge to avoid micrometre-wide slivers.
    if(v.d>=-.00027&&v.d<.101)for(const h of hems)if(abs(h-v.d)<.00027)v.d=h
  }
  function add(a,b,row){
    if(b<a){const t=a;a=b;b=t}
    const id=(a*n+b)*32+row
    if(cache.has(id))return cache.get(id)
    const A=points[a],B=points[b]
    const t=a===b?0:(hems[row]-A.d)/(B.d-A.d)
    const L=a===b?A:fabricPoint(outer,mix(A.x,B.x,t),mix(A.y,B.y,t),mix(A.z,B.z,t),length)
    const k=vertices.length
    vertices.push({...L,d:a===b?A.d:hems[row],a,b,t})
    cache.set(id,k)
    return k
  }
  const poly=[]
  for(let f=0;f<tri.length;f+=3){
    const d0=points[tri[f]].d,d1=points[tri[f+1]].d,d2=points[tri[f+2]].d
    const lo=min(d0,d1,d2),hi=max(d0,d1,d2)
    if(hi<=0)continue
    for(let row=0;row<hems.length-1;row++){
      const low=hems[row],high=hems[row+1]
      if(low>hi)break
      if(high<lo)continue
      poly.length=0
      for(let k=0;k<3;k++){
        const a=tri[f+k],b=tri[f+(k+1)%3]
        const u=points[a].d,v=points[b].d
        if(u>=low&&u<=high)poly.push(add(a,a,0))
        if(u<low&&v>low)poly.push(add(a,b,row))
        if(u<high&&v>high)poly.push(add(a,b,row+1))
        if(u>high&&v<high)poly.push(add(a,b,row+1))
        if(u>low&&v<low)poly.push(add(a,b,row))
      }
      for(let k=2;k<poly.length;k++)index.push(poly[0],poly[k-1],poly[k])
    }
  }
  const geometry=createGeometry(vertices.length,index)
  const attrs=geometry.attributes
  for(let k=0;k<vertices.length;k++){
    const {a,b,t,u,v}=vertices[k]
    weights(body,attrs,k,[a,b],[1-t,t])
    attrs.uv.setXY(k,clamp(u),clamp(v))
  }
  const topo=topology(vertices.length,index)
  const active=[]
  for(let i=0;i<vertices.length;i++){
    const {d,x,y,z}=vertices[i]
    const X=abs(x)
    const side=smooth(.096,.054,z)
    const axilla=smooth(.063+.011*side,.028+.010*side,abs(X-.18))*smooth(.088+.011*side,.046+.023*side,abs(y-1.253-.003*side))
    const elbow=smooth(.103,.044,abs(X-.319))*smooth(.074,.033,abs(y-1.154))*smooth(-.023,.022,z)
    const collar=smooth(.122,.074,X)*smooth(1.378,1.435,y)
    const seat=smooth(.084,.029,X)*smooth(.124,.062,abs(y-.786))
    vertices[i].pressure=outer?max(axilla,collar,.89*elbow):seat
    vertices[i].bend=outer?0:smooth(.022,-.023,z)*smooth(.119,.051,abs(y-.48))
    vertices[i].sleeve=outer?smooth(.139,.08,abs(X-.39))*smooth(.185,.113,abs(y-1.042)):0
    if(d<.027)continue
    const chest=outer?smooth(.208,.144,abs(x))*smooth(.012,.081,z)*smooth(1.40,1.33,y):0
    const tight=1-smooth(.056,.109,d)
    const relax=(1-tight)*(outer?.28+.58*chest:.27)*(1-vertices[i].pressure)
    active.push({i,relax,passes:chest>.01?22:5})
  }
  const bridge=outer?[]:kneePattern(vertices)
  return {vertices,geometry,topo,active,chest:active.filter(v=>v.passes>5),bridge,work:new Float32Array(3*vertices.length),source:new Float32Array(3*vertices.length),normal:new Float32Array(3*vertices.length)}
}

// Across a deep knee flex the calf and thigh can almost touch. The back of
// the trouser leg should span that crease instead of following its interior.
function kneePattern(vertices){
  const pins=[.343,.619]
  const rows=pins.map(y=>vertices.flatMap((v,i)=>abs(v.y-y)<.017&&v.z<.016?[i]:[]))
  const knots=[]
  for(let i=0;i<vertices.length;i++){
    const {x,y,z}=vertices[i]
    const blend=smooth(.137,.085,abs(y-.481))*smooth(.016,-.027,z)
    if(!blend)continue
    const t=clamp((y-pins[0])/(pins[1]-pins[0]))
    const edges=rows.map((band,k)=>{
      const sx=x+(x<0?-1:1)*(.114-(k?.103:.121))*(-1)
      const out=[]
      let sum=0
      for(const id of band){
        const v=vertices[id]
        if(abs(v.x-sx)>.032)continue
        const w=bell((v.x-sx)/.013)*bell((v.y-pins[k])/.012)
        out.push([id,w]);sum+=w
      }
      for(const pair of out)pair[1]*=(k?t:1-t)/sum
      return out
    })
    if(edges.every(a=>a.length))knots.push({i,blend,weights:edges.flat()})
  }
  return knots
}

// Subtle sportswear panel seams, centre zip and pocket welts in the same
// atlas as the twill. This keeps the details present in a standard GLB.
function panelTexture(outer){
  const w=512,h=1024,bytes=new Uint8Array(w*h*4)
  const line=(d,width)=>smooth(width+.0009,width-.0005,abs(d))
  let seed=65391
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const u=(i+.5)/w,v=(j+.5)/h
    const x=u*.57,y=.81+.74*v
    let value=226
    if(outer){
      const seam=y-1.321+.048*sin(x*15-.4)+.37*max(0,x-.2)
      value+=seam>.0?10:-3
      value+=16*line(seam,.0025)-28*line(seam-.003,.001)
      const pocket=x-.056-.44*(y-1.147)
      const end=smooth(1.135,1.144,y)*smooth(1.229,1.222,y)
      value+=end*(21*line(pocket,.005)-37*line(pocket-.002,.0015))
      const zip=smooth(.009,.006,x)
      value+=zip*(8+9*cos(1400*y))-72*line(x-.001,.0014)+22*line(x-.004,.001)-30*line(x-.008,.001)
      value+=smooth(.25,.31,x)*(13*line(y-1.085+.45*(x-.38),.02)-28*line(y-1.076+.45*(x-.38),.006))
      value+=8*sin(800*x)*smooth(1.14,1.129,y)
    }else{
      const seam=(u-.10-.016*cos(v*6))*.25
      value+=-22*smooth(.012,-.012,seam)+21*line(seam,.002)-32*line(seam-.0038,.0013)
      const welt=(v-.87+.37*u)*.46
      value+=smooth(.14,.12,u)*(24*line(welt,.005)-39*line(welt-.001,.002))
      value+=13*cos(296*u)*max(smooth(.033,.026,v),smooth(.965,.971,v))
    }
    seed=Math.imul(1664525,seed)+1013904223|0
    const c=max(0,min(255,value+10*seed/2147483648)),k=(j*w+i)*4
    bytes[k]=bytes[k+1]=bytes[k+2]=c;bytes[k+3]=255
  }
  const map=texture(bytes,w,h,'Panel stitching')
  map.wrapS=map.wrapT=ClampToEdgeWrapping
  return map
}

function easeAt(v,outer,fit){
  const {d,x,y,z,u,edge}=v
  const X=abs(x)
  const rib=smooth(.031,.076,d)
  const hem=.0025+.0012*bell((d-.002)/.0016)+.0008*bell((d-.028)/.002)-.0007*bell((d-.031)/.0022)
  const seam=smooth(.012,.005,d)*smooth(.001,.003,d)
  // Gathering happens mostly below the shoulders and either side of the
  // spinal channel. Preserve the shoulder seam and bridge that narrow groove.
  const armhole=smooth(1.282,1.191,y)
  const elbow=1-.89*smooth(.096,.042,abs(y-1.142))*smooth(.17,.252,X)
  const spine=1-smooth(.062,.018,X)*smooth(-.032,-.081,z)
  const anchor=outer?armhole*elbow*spine:1-smooth(.75,.895,y)
  const f=.5+.325*fit*anchor
  let space,fold,t=0,tone=1
  if(outer){
    const sleeve=smooth(.211,.29,X)
    const inside=smooth(.018,-.053,z)
    const inner=smooth(.04,.1,X)*smooth(.175,.11,X)
    const elbow=bell((X-.343)/.045)*bell((y-1.149)/.075)
    const lower=bell((y-1.16)/.086)
    const cuff=bell((d-.071)/.043)
    const tension=sin(y*127+X*32+z*68)+.55*sin(y*198-X*40+z*97)
    const sweep=sin(67*y+13*x+14*z)+.49*sin(102*y-27*x-30*z)
    space=mix(.006+.017*f,.007+.021*f,sleeve)+.006*lower+.005*cuff
    fold=.0028*sweep+.0028*(.15+elbow+.68*cuff)*tension+.002*lower*sin(82*x+32*y)
    const yoke=1.321-.048*sin(X*15-.4)-.37*max(0,X-.2)
    const chest=smooth(.076,.029,abs(y-yoke))*smooth(.06,.105,X)
    t=.047*chest+.17*smooth(.006,.002,X)*smooth(.019,.075,z)
    t+=.32*seam+.21*bell((d-.028)/.0012)
    tone+=.085*chest-.15*smooth(.037,.028,d)-.08*inside*inner
    if(edge===2)space*=.55
    const pit=smooth(.106,.151,X)*smooth(.309,.248,X)*bell((y-1.223)/.115)
    space*=1-.91*pit
    fold*=1-.96*pit
  }else{
    const thigh=smooth(.52,.78,y)
    const seat=smooth(.73,.87,y)
    const knee=bell((y-.46)/.073),cuff=bell((d-.076)/.058)
    const bias=sin(y*104+23*x-31*z)+.46*cos(y*167-40*x+35*z)
    const roll=.54*sin(20*x+37*z+y*35)+.46*sin(42*x-58*z+y*23)
    const sidewall=1-smooth(.48,.85,u)
    space=mix(.010+.024*f,.003+.010*f,seat)+.005*cuff
    fold=.0024*(knee+.72*cuff)*bias+.0026*roll
    const inner=(1-smooth(.025,.106,X))*smooth(.45,.66,y)*smooth(.94,.81,y)
    const compression=(1-.91*inner)*(1-.72*(1-sidewall)*(1-seat))
    space*=compression;fold*=compression
    t+=.34*seam+.29*bell((d-.028)/.0015)
    t+=.135*smooth(.09,.015,u)*rib
    tone+=.12*sidewall-.19*smooth(.031,.021,d)-.045*thigh
  }
  const amount=mix(hem,max(.0018,space+fold),rib)
  return {amount,ratio:clamp(t),value:tone*1.31*(1+.095*fold/.005)}
}

// Smooth the cloth across concave anatomy while keeping a conservative
// gap from the underlying body. The rib knit holds cuffs and waist fixed.
function relaxShape(piece){
  const {work,source,normal,topo}=piece
  const {offsets,neighbors}=topo
  const p=piece.geometry.attributes.position.array
  // The short solve ends by copying pass five into both buffers. Later
  // Jacobi passes read those fixed points but only write the chest panel.
  for(let pass=0;pass<22;pass++){
    const active=pass>5?piece.chest:piece.active
    if(!active.length)break
    const r=pass%2?work:p,w=pass%2?p:work
    if(pass===0)w.set(r)
    for(let k=0;k<active.length;k++){
      const {i,passes}=active[k]
      const relax=active[k].relax*(1-piece.bend*piece.vertices[i].bend)
      const j=3*i
      if(pass===passes){w[j]=r[j];w[j+1]=r[j+1];w[j+2]=r[j+2];continue}
      let x=0,y=0,z=0
      const lo=offsets[i],hi=offsets[i+1]
      for(let a=lo;a<hi;a+=2){
        const b=3*neighbors[a]
        x+=r[b];y+=r[b+1];z+=r[b+2]
      }
      const inv=2/(hi-lo)
      x=mix(r[j],x*inv,relax);y=mix(r[j+1],y*inv,relax);z=mix(r[j+2],z*inv,relax)
      const correction=max(0,(source[j]-x)*normal[j]+(source[j+1]-y)*normal[j+1]+(source[j+2]-z)*normal[j+2])
      w[j]=x+normal[j]*correction;w[j+1]=y+normal[j+1]*correction;w[j+2]=z+normal[j+2]*correction
    }
  }
  if(piece.bend>.03)for(const {i,blend,weights} of piece.bridge){
    const f=piece.bend*blend
    for(let j=0;j<3;j++){
      let target=0
      for(const [k,w] of weights)target+=p[3*k+j]*w
      p[3*i+j]=mix(p[3*i+j],target,f)
    }
  }
  if(piece.bend>.03&&piece.bridge.length)for(let pass=0;pass<12;pass++){
    work.set(p)
    for(const {i} of piece.bridge){
      const j=3*i,lo=offsets[i],hi=offsets[i+1]
      const {y:h,z:d}=piece.vertices[i]
      const f=.75*piece.bend*smooth(.01,-.036,d)*smooth(.139,.092,abs(h-.481))
      let x=0,y=0,z=0
      for(let a=lo;a<hi;a+=2){
        const b=3*neighbors[a]
        x+=work[b];y+=work[b+1];z+=work[b+2]
      }
      const inv=2/(hi-lo)
      p[j]=mix(work[j],x*inv,f);p[j+1]=mix(work[j+1],y*inv,f);p[j+2]=mix(work[j+2],z*inv,f)
    }
  }
}
export function createTailored(body,outer){
  const name=outer?'Studio warm-up jacket':'Tapered track trousers'
  const mat=textile(name,10,outer?16:20)
  // At a compressed joint the real clearance can be below a depth-buffer
  // step. Bias the fitted layer slightly toward the camera in the preview.
  mat.polygonOffset=true
  mat.polygonOffsetUnits=-4
  const legs=['l','r'].map(side=>['thigh_','calf_','foot_'].map(name=>3*body.jointNames.indexOf(name+side)))
  const outward=creaseNormals(body,outer)
  function bent(p,[a,b,c]){
    const dx=p[a]-p[b],dy=p[a+1]-p[b+1],dz=p[a+2]-p[b+2]
    const ex=p[c]-p[b],ey=p[c+1]-p[b+1],ez=p[c+2]-p[b+2]
    const angle=(dx*ex+dy*ey+dz*ez)/(Math.hypot(dx,dy,dz)*Math.hypot(ex,ey,ez))
    return smooth(-.98,-.47,angle)
  }
  mat.map=panelTexture(outer)
  let piece,mesh,length,fit,shape
  function update(m,look,safety){
    const next=outer?0:clamp(.5+(look.bottomLength||0)/200)*2-1
    if(!piece||next!==length){
      if(mesh)release(mesh,false)
      piece=cut(body,outer,next)
      mesh=draw(name,piece.geometry,mat)
      length=next;fit=undefined
    }
    const ease=2*clamp(.5+(outer?look.outerFit||0:look.bottomFit||0)/200)-1
    if(ease!==fit){
      shape=piece.vertices.map(v=>easeAt(v,outer,ease))
      fit=ease
    }
    mode(mat,look.shade)
    const {base,trim}=colors(look,outer?'outer':'bottom')
    const {position,color}=piece.geometry.attributes
    const p=m.positions,n=outward(m),S=m.stature/174
    const bend=outer?0:max(bent(m.joints,legs[0]),bent(m.joints,legs[1]))
    // The head can move next to a cuff or a knee. Compare the actual
    // post-contact inputs, including normals and bend, before reusing a
    // fit. A color change still repaints without touching geometry.
    const previous=m.facePlayback?piece.previous:null
    let same=!!previous&&piece.bend===bend
    piece.bend=bend
    const clearance=smooth(103,117,m.tapes.hips.cm)
    for(let k=0;k<piece.vertices.length;k++){
      const v=piece.vertices[k],a=3*v.a,b=3*v.b,t=v.t
      const {amount,ratio,value}=shape[k]
      const x=mix(p[a],p[b],t),y=mix(p[a+1],p[b+1],t),z=mix(p[a+2],p[b+2],t)
      const nx=mix(n[a],n[b],t),ny=mix(n[a+1],n[b+1],t),nz=mix(n[a+2],n[b+2],t)
      const toward=smooth(.11,.65,-Math.sign(v.x)*nx)
      const pressure=max(v.pressure,piece.bend*v.bend,max(.82*clearance,.91*toward)*v.sleeve)
      const minimum=outer?.00008+.00014*smooth(.054,.096,v.z):.000085
      const allowance=mix(amount,min(amount,minimum),pressure)*S
      const d=safety?safety(v,x,y,z,nx,ny,nz,allowance):allowance
      const j=3*k,gap=min(.004,d*.84)
      piece.work[j]=x+nx*d;piece.work[j+1]=y+ny*d;piece.work[j+2]=z+nz*d
      if(same&&(piece.work[j]!==previous[j]||piece.work[j+1]!==previous[j+1]||piece.work[j+2]!==previous[j+2]||
        Math.fround(x+nx*gap)!==piece.source[j]||Math.fround(y+ny*gap)!==piece.source[j+1]||Math.fround(z+nz*gap)!==piece.source[j+2]||
        Math.fround(nx)!==piece.normal[j]||Math.fround(ny)!==piece.normal[j+1]||Math.fround(nz)!==piece.normal[j+2]))same=false
      piece.source[j]=x+nx*gap;piece.source[j+1]=y+ny*gap;piece.source[j+2]=z+nz*gap
      piece.normal[j]=nx;piece.normal[j+1]=ny;piece.normal[j+2]=nz
      tint(color,k,base,trim,ratio,value)
    }
    if(same){
      color.needsUpdate=true
      return mesh
    }
    if(m.facePlayback){
      if(previous)previous.set(piece.work)
      else piece.previous=piece.work.slice()
    }else piece.previous=null
    position.array.set(piece.work)
    relaxShape(piece)
    finish(piece.geometry)
    return mesh
  }
  return {update,dispose(){if(mesh)release(mesh)}}
}
