// Refitting a skinned garment from the body of its author to another one.
// Synthetic only: tubes and boxes of skin in tubes and boxes of cloth.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {Matrix4,Triangle,Vector3} from 'three'

// Stand in for the generated tables and the body poser, which need the private
// character pack.
const hooks=registerHooks({load(url,ctx,next){
  const source=url.endsWith('/epic/tables.js')?'export default {textiles:[]}':
    url.endsWith('/posing/index.js')?'export const createPoser=()=>()=>{throw Error("No poser")}':null
  return source===null?next(url,ctx):{format:'module',shortCircuit:true,source}
}})
const {fitForPreview,followWearer,steering,wearerFit}=await import('../../src/clothing/wearer-fit.js')
const {encodeWearer}=await import('../../src/clothing/garment-wearer.js')
const {createTailored}=await import('../../src/clothing/tailored.js')
const {addGarment,createWardrobe,normalizeWardrobe,packWardrobe}=await import('../../src/clothing/wardrobe.js')
hooks.deregister()

const columns=48,skinRadius=.12,skinStep=.02,skinRows=81
const base64=array=>Buffer.from(array.buffer).toString('base64')

// A mesh in parts, each carried by one joint.
function mesh(){return {points:[],triangles:[],owner:[]}}
function push(into,points,triangles,joint){
  const base=into.owner.length
  // One at a time: a large part has too many to spread.
  for(const v of points)into.points.push(v)
  for(const v of triangles)into.triangles.push(v+base)
  for(let i=0;i<points.length/3;i++)into.owner.push(joint)
}
// Around a vertical axis at x, wound outward.
function tube(into,joint,{radius,from,to,step=skinStep,x=0}){
  const points=[],triangles=[],rows=Math.round((to-from)/step)+1
  for(let r=0;r<rows;r++)for(let c=0;c<columns;c++){
    const a=2*Math.PI*c/columns
    points.push(x+radius*Math.sin(a),from+step*r,radius*Math.cos(a))
  }
  for(let r=0;r+1<rows;r++)for(let c=0;c<columns;c++){
    const a=r*columns+c,b=r*columns+(c+1)%columns,d=a+columns,e=b+columns
    triangles.push(a,b,e,a,e,d)
  }
  push(into,points,triangles,joint)
}
// A box of subdivided faces, outward wound.
function box(into,joint,lo,hi,{open=false}={}){
  const n=10
  for(let axis=0;axis<3;axis++)for(const side of [0,1]){
    if(open&&axis===1&&side)continue
    const u=(axis+1)%3,v=(axis+2)%3,points=[],triangles=[]
    for(let i=0;i<=n;i++)for(let j=0;j<=n;j++){
      const p=[0,0,0]
      p[axis]=side?hi[axis]:lo[axis]
      p[u]=lo[u]+(hi[u]-lo[u])*i/n
      p[v]=lo[v]+(hi[v]-lo[v])*j/n
      points.push(...p)
    }
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
      const a=i*(n+1)+j,b=a+n+1
      triangles.push(...side?[a,b,b+1,a,b+1,a+1]:[a,b+1,b,a,a+1,b+1])
    }
    push(into,points,triangles,joint)
  }
}

// The character: its joints and the skin of its author.
function character(jointNames,joints,skin){
  const count=skin.owner.length,positions=Float32Array.from(skin.points)
  const weights={offsets:Uint32Array.from({length:count+1},(_,i)=>i),jointIds:Uint32Array.from(skin.owner),
    weights:new Float64Array(count).fill(1)}
  const rotations=Float32Array.from(jointNames.flatMap(()=>[0,0,0,1]))
  return {body:{jointNames,triangles:Uint32Array.from(skin.triangles),anchor:new Float32Array(3*count)},
    model:{restPositions:positions,restJoints:Float32Array.from(joints),restRotations:rotations,skin:weights},
    rotations}
}
// The same character with every vertex moved by shape([x,y,z]).
function reshaped(model,shape){
  const each=values=>{
    const out=values.slice()
    for(let i=0;i<out.length;i+=3)out.set(shape([values[i],values[i+1],values[i+2]]),i)
    return out
  }
  return {...model,restPositions:each(model.restPositions),restJoints:each(model.restJoints)}
}
// Project geometry of cloth which was made on this character.
function garment({model,body,rotations},cloth,hidden){
  const n=cloth.owner.length
  return {version:3,parts:[{region:'cloth',positions:cloth.points.map(v=>1000*v),indices:cloth.triangles}],
    wearer:encodeWearer({positions:model.restPositions,joints:model.restJoints,rotations}),
    skin:{version:1,joints:body.jointNames,bindJoints:Array.from(model.restJoints),influences:1,
      indices:base64(Uint16Array.from(cloth.owner)),weights:base64(new Uint16Array(n).fill(65535)),
      ...hidden&&{hidden}}}
}
function fit(set,cloth,model,geometry=garment(set,cloth)){
  const points=Float32Array.from(cloth.points)
  return {points,out:wearerFit({geometry,points,triangles:cloth.triangles,body:set.body,model})}
}

// A trunk which stands on the floor, and tubes of cloth around its middle.
function trunk(){
  const skin=mesh()
  tube(skin,0,{radius:skinRadius,from:0,to:skinStep*(skinRows-1)})
  return character(['pelvis','hand_l','foot_l','foot_r'],[0,.9,0, .2,.9,0, .05,0,0, -.05,0,0],skin)
}
function sleeve(gap,cloth=mesh()){
  tube(cloth,0,{radius:skinRadius+gap,from:.8,to:1.2})
  return cloth
}
const radial=(p,i)=>Math.hypot(p[3*i],p[3*i+2])
// Swells (or, negative, flattens) the front of the trunk about the height of 1 m.
const bumped=(depth,size=.02)=>([x,y,z])=>{
  const r=Math.hypot(x,z),d=Math.hypot(x,y-1,z-r)
  const s=1+depth*Math.exp(-d*d/(2*size*size))/r
  return [x*s,y,z*s]
}
// The height of each cloth vertex over the skin of the bumped trunk, near the bump.
function heights(points,depth,size=.02){
  const out=[]
  for(let i=0;i<points.length/3;i++){
    const x=points[3*i],y=points[3*i+1],z=points[3*i+2]
    if(z<0||Math.hypot(x,y-1)>.015)continue
    const a=Math.atan2(x,z),at=[skinRadius*Math.sin(a),y,skinRadius*Math.cos(a)]
    const [bx,,bz]=bumped(depth,size)(at)
    out.push(radial(points,i)-Math.hypot(bx,bz))
  }
  assert.ok(out.length>0)
  return out
}

test('on the body of the author the very same points come back',()=>{
  const set=trunk(),cloth=sleeve(.008)
  const geometry=garment(set,cloth)
  const {points,out}=fit(set,cloth,set.model,geometry)
  assert.equal(out,points)
  // Also through a copy of that body.
  const copy=fit(set,cloth,reshaped(set.model,p=>p),geometry)
  assert.equal(copy.out,copy.points)
})

test('a taller and wider body keeps the height of the cloth over its skin',()=>{
  const set=trunk(),cloth=sleeve(.008)
  const {points,out}=fit(set,cloth,reshaped(set.model,([x,y,z])=>[1.2*x,1.08*y,1.2*z]))
  assert.notEqual(out,points)
  for(let i=0;i<out.length/3;i++){
    assert.ok(Math.abs(radial(out,i)-1.2*skinRadius-.008)<.001,String(radial(out,i)))
    assert.ok(Math.abs(out[3*i+1]-1.08*points[3*i+1])<.001)
  }
})

test('cloth which its author left over the skin is raised over a swelling',()=>{
  const set=trunk(),cloth=sleeve(.002)
  const {out}=fit(set,cloth,reshaped(set.model,bumped(.012)))
  for(const height of heights(out,.012))assert.ok(height>.0015,String(height))
})

test('two layers keep their order over a swelling and a flat place',()=>{
  // Both lie higher than the clearance which is won back.
  const set=trunk(),cloth=sleeve(.005,sleeve(.0035))
  const inner=cloth.owner.length/2
  for(const depth of [.012,-.012]){
    const {out}=fit(set,cloth,reshaped(set.model,bumped(depth)))
    for(let i=0;i<inner;i++)assert.ok(radial(out,inner+i)>radial(out,i)+.0005,depth+' '+i)
  }
})

test('cloth which its author sank into the skin stays sunk and raises nothing',()=>{
  const set=trunk(),cloth=sleeve(-.002)
  const {out}=fit(set,cloth,reshaped(set.model,bumped(.012)))
  for(const height of heights(out,.012))assert.ok(height<-.004,String(height))
})

test('cloth over skin which is not drawn raises nothing',()=>{
  const set=trunk(),cloth=sleeve(.002),count=set.model.restPositions.length/3
  const hidden={count,bits:base64(new Uint8Array(Math.ceil(count/8)).fill(255))}
  const {out}=fit(set,cloth,reshaped(set.model,bumped(.012)),garment(set,cloth,hidden))
  for(const height of heights(out,.012))assert.ok(height<0,String(height))
})

test('a neighbouring part which runs into the trunk does not move its cloth',()=>{
  const skin=mesh()
  tube(skin,0,{radius:skinRadius,from:0,to:skinStep*(skinRows-1)})
  // An arm beside the trunk, too far from its cloth to steer it.
  tube(skin,1,{radius:.04,from:.6,to:1.4,x:.24})
  const set=character(['pelvis','hand_l','foot_l','foot_r'],[0,.9,0, .24,.9,0, .05,0,0, -.05,0,0],skin)
  const cloth=sleeve(.008),n=cloth.points.length
  // Its own sleeve makes the arm take part in the fit.
  tube(cloth,1,{radius:.042,from:.8,to:1.2,x:.24})
  // The arm comes to 4 mm under the side of the trunk's cloth.
  const {points,out}=fit(set,cloth,reshaped(set.model,([x,y,z])=>[x>.19?x-.076:x,y,z]))
  assert.notEqual(out,points)
  // Within the step of the wearer record, which holds the body of the author.
  for(let i=0;i<n;i++)assert.ok(Math.abs(out[i]-points[i])<1e-4,i+' '+out[i]+' '+points[i])
})

test('the skin which steers the cloth is raised by 10 mm at most',()=>{
  const set=trunk(),cloth=sleeve(.002),count=set.model.restPositions.length/3
  const hidden={count,bits:base64(new Uint8Array(Math.ceil(count/8)).fill(255))}
  const model=reshaped(set.model,bumped(.05))
  // The same fit with and without the raise: hidden skin raises nothing.
  const {out}=fit(set,cloth,model),plain=fit(set,cloth,model,garment(set,cloth,hidden)).out
  let most=0
  for(let i=0;i<out.length/3;i++)most=Math.max(most,Math.hypot(...[0,1,2].map(a=>out[3*i+a]-plain[3*i+a])))
  assert.ok(most>.004&&most<.0101,String(most))
})

// Two legs: a box for each foot with a shin above it.
const feet=['calf_l','foot_l','calf_r','foot_r']
function legs(){
  const skin=mesh()
  for(const [joint,x] of [[0,.12],[2,-.12]]){
    tube(skin,joint,{radius:.04,from:.08,to:.5,x})
    box(skin,joint+1,[x-.04,0,-.05],[x+.04,.08,.15])
  }
  return character(feet,[.12,.5,0, .12,.08,0, -.12,.5,0, -.12,.08,0],skin)
}
// Around each foot a box whose sole lies so deep under the skin, and a shaft.
// It is open at the top, where the shin comes out.
function footwear(sole,{shaft=false}={}){
  const cloth=mesh(),parts=[]
  for(const [joint,x] of [[0,.12],[2,-.12]]){
    const start=cloth.owner.length
    box(cloth,joint+1,[x-.045,-sole,-.055],[x+.045,.085,.155],{open:true})
    parts.push([start,cloth.owner.length])
    if(shaft)tube(cloth,joint,{radius:.042,from:.14,to:.4,x})
  }
  return {...cloth,parts}
}
// Longer and higher feet, as wide as before.
const longer=([x,y,z])=>y<.0801?[x,1.3*y,1.2*z]:[x,y+.024,z]
const distance=(p,a,b)=>Math.hypot(p[3*a]-p[3*b],p[3*a+1]-p[3*b+1],p[3*a+2]-p[3*b+2])
// The one factor by which all distances within each foot have changed.
function scales(points,out,parts){
  return parts.map(([from,to])=>{
    const ratios=[]
    for(let a=from;a<to;a+=7)for(let b=a+31;b<to;b+=53){
      if(distance(points,a,b)>.01)ratios.push(distance(out,a,b)/distance(points,a,b))
    }
    assert.ok(Math.max(...ratios)-Math.min(...ratios)<1e-4,Math.min(...ratios)+' '+Math.max(...ratios))
    return ratios[0]
  })
}

test('footwear keeps its shape and its sole stays level under the foot',()=>{
  const set=legs(),shoes=footwear(.012)
  const {points,out}=fit(set,shoes,reshaped(set.model,longer))
  for(const [side,scale] of scales(points,out,shoes.parts).entries()){
    assert.ok(scale>1.05&&scale<1.3,String(scale))
    const [from,to]=shoes.parts[side]
    for(let i=from;i<to;i++)if(points[3*i+1]<-.0119)assert.ok(Math.abs(out[3*i+1]+.012*scale)<.0005,String(out[3*i+1]))
  }
})

test('the shaft of a boot is raised like cloth while its foot stays in one piece',()=>{
  const set=legs(),boots=footwear(.012,{shaft:true})
  const swell=p=>{
    const [x,y,z]=longer(p),side=Math.sign(x)
    if(p[1]<.0801)return [x,y,z]
    // The swelling is where the author's shin was 0.3 m high.
    const dx=x-.12*side,r=Math.hypot(dx,z),d=Math.hypot(dx,p[1]-.3,z-r)
    const s=1+.012*Math.exp(-d*d/(2*.02**2))/r
    return [.12*side+dx*s,y,z*s]
  }
  const {points,out}=fit(set,boots,reshaped(set.model,swell))
  scales(points,out,boots.parts)
  // The front of the left shaft at the middle of the swelling.
  let found=0
  for(let i=0;i<points.length/3;i++){
    if(Math.abs(points[3*i]-.12)>.001||Math.abs(points[3*i+1]-.3)>.001||points[3*i+2]<0)continue
    const height=out[3*i+2]-(.04+.012)
    assert.ok(height>.0015,String(height))
    found++
  }
  assert.equal(found,1)
})

test('a sock is not footwear: it follows the skin of the foot',()=>{
  const set=legs(),sock=footwear(.001)
  const {out}=fit(set,sock,reshaped(set.model,longer))
  for(const [from,to] of sock.parts){
    const extent=axis=>{
      let low=Infinity,high=-Infinity
      for(let i=from;i<to;i++){low=Math.min(low,out[3*i+axis]);high=Math.max(high,out[3*i+axis])}
      return high-low
    }
    // Longer as the foot, but not wider: one piece would grow both ways.
    assert.ok(Math.abs(extent(2)-1.2*.2-.01)<.004,String(extent(2)))
    assert.ok(Math.abs(extent(0)-.08-.01)<.01,String(extent(0)))
  }
})

test('other skin weights bind the cloth again',()=>{
  const set=trunk(),cloth=sleeve(.008),geometry=garment(set,cloth)
  const count=set.model.restPositions.length/3
  // The half of the trunk which the second weights give to another joint.
  const other=v=>v%columns>columns/2
  const changed={...set.model,skin:{...set.model.skin,
    jointIds:Uint32Array.from({length:count},(_,v)=>other(v)?1:0)}}
  const delta=Float32Array.from({length:3*count},(_,i)=>i%3===1&&other(Math.floor(i/3))?1:0)
  // A point of the cloth at the border of the halves.
  const at=columns/2
  const moved=model=>{
    fit(set,cloth,model,geometry)
    const out=new Float32Array(cloth.points.length)
    followWearer(geometry,delta,1,out)
    return out[3*at+1]
  }
  // Less than half, because the column of the point itself does not move.
  assert.ok(moved(set.model)>.25)
  assert.ok(moved(changed)<.01)
  assert.ok(moved(set.model)>.25)
})

// The frame which the editor hands to a layer for this model.
const frameOf=(set,model)=>({...model,positions:model.restPositions,joints:model.restJoints,
  rotations:set.rotations,skinMatrices:null,stature:169})
function layered(){
  const set=trunk(),cloth=sleeve(.008)
  const wardrobe=createWardrobe()
  const item=addGarment(wardrobe,'projectGarment',{geometry:garment(set,cloth),baseCoverage:'top'})
  let frame=frameOf(set,set.model)
  const layer=createTailored(set.body,item,{identity:()=>frame})
  const wear=(model,posed)=>{
    frame={...frameOf(set,model),...posed}
    layer.update(frame,item,0)
    return layer.positions.slice()
  }
  return {set,cloth,item,layer,wear}
}

test('a worn layer is refitted when the body changes, and returns exactly',()=>{
  const {set,cloth,item,layer,wear}=layered()
  const own=wear(set.model)
  cloth.points.forEach((v,i)=>assert.ok(Math.abs(own[i]-v)<1e-5))
  const model=reshaped(set.model,([x,y,z])=>[1.2*x,1.08*y,1.2*z])
  const other=wear(model)
  // Bound to the joints of that body, so it stands where the fit puts it.
  const {out}=fit(set,cloth,model,item.geometry)
  out.forEach((v,i)=>assert.ok(Math.abs(other[i]-v)<1e-5,i+' '+other[i]+' '+v))
  assert.deepEqual(wear(reshaped(set.model,p=>p)),own)
  layer.dispose()
})

test('a body where only a joint moved binds the worn layer to it',()=>{
  const {set,cloth,layer,wear}=layered()
  wear(set.model)
  const restJoints=set.model.restJoints.map((v,i)=>i===1?v+.1:v)
  // A surface point of the shown frame moves too, so the cloth is posed again.
  // Left bound to the joints it had, it would rise with the joint.
  const positions=set.model.restPositions.map((v,i)=>i?v:v+.001)
  wear({...set.model,restJoints},{positions}).forEach((v,i)=>assert.ok(Math.abs(v-cloth.points[i])<1e-5,i+' '+v))
  layer.dispose()
})

test('the drag preview follows the body, does not add up and returns',()=>{
  const {set,layer,wear}=layered()
  const own=wear(set.model)
  const shown=()=>layer.group.children[0].geometry.attributes.position.array
  const delta=Float32Array.from(set.model.restPositions,(_,i)=>i%3===1?.1:0)
  const raised=(by)=>shown().forEach((v,i)=>assert.ok(Math.abs(v-own[i]-(i%3===1?by:0))<1e-5,i+' '+v))
  for(const scale of [1,1,.5]){
    layer.previewSurface({delta,scale})
    raised(.1*scale)
  }
  layer.previewSurface({delta:new Float32Array(delta.length),scale:1})
  assert.deepEqual(Array.from(shown()),Array.from(own))
  // A slant turns the surface, and the return puts its shading back too.
  const attribute=()=>layer.group.children[0].geometry.attributes.normal.array
  const turned=()=>Math.max(...attribute().map((v,i)=>Math.abs(v-smooth[i])))
  const smooth=attribute().slice()
  layer.previewSurface({delta:Float32Array.from(delta,(_,i)=>i%3===0?set.model.restPositions[i+1]-1:0),scale:1})
  assert.ok(turned()>.3,String(turned()))
  layer.previewSurface({delta:new Float32Array(delta.length),scale:1})
  assert.ok(turned()<.05,String(turned()))
  layer.dispose()
})

// A whole person in closed parts, in two builds with the same vertices. Arms are
// spread. Each part runs along one axis through a chain of joints.
const builds={
  small:{tall:1,trunk:[1,1],limb:1,hips:.1,belly:0},
  large:{tall:1.12,trunk:[1.3,1.45],limb:1.3,hips:.125,belly:.03}
}
const personJoints=['pelvis','spine','thigh_l','calf_l','foot_l','thigh_r','calf_r','foot_r',
  'upperarm_l','lowerarm_l','hand_l','upperarm_r','lowerarm_r','hand_r']
const jointParents=[-1,0,0,2,3,0,5,6,1,8,9,1,11,12]
const limbs=build=>[1,-1].flatMap(side=>[
  {leg:side,axis:1,from:.01,to:.91,centre:[side*build.hips,0,0],radius:t=>(.045+.027*t)*build.limb,
    scale:build.tall},
  {arm:side,axis:0,from:.15,to:.75,centre:[0,1.4*build.tall,0],radius:t=>(.052-.022*t)*build.limb,
    scale:side*build.tall}
])
const trunkPart=build=>({axis:1,from:.85,to:1.5,centre:[0,0,0],scale:build.tall,
  radius:()=>.13,stretch:build.trunk,
  swell:(a,y)=>build.belly*Math.exp(-((y-1.1)**2)/(2*.08**2))*Math.max(0,Math.cos(a))**2})
// Weights by the place along a part, blended within 6 cm of each joint.
function chain(part,along){
  const ids=name=>personJoints.indexOf(name)
  const side=part.leg>0||part.arm>0?'_l':'_r'
  const steps=part.leg?[['foot'+side,.1],['calf'+side,.5],['thigh'+side,.89],['pelvis']]:
    part.arm?[['spine',.2],['upperarm'+side,.45],['lowerarm'+side,.7],['hand'+side]]:
    [['pelvis',1.18],['spine']]
  for(let i=0;i+1<steps.length;i++){
    const t=(along-(steps[i][1]-.06))/.12
    if(t<0)return [[ids(steps[i][0]),1]]
    if(t<1)return [[ids(steps[i][0]),1-t],[ids(steps[i+1][0]),t]]
  }
  return [[ids(steps.at(-1)[0]),1]]
}
// One part from `from` to `to` (in the units of the small build), this far out.
function shell(into,part,{from,to,gap=0,rows,around,cap=false}){
  const base=into.rows.length
  const point=(a,along,radius,scale)=>{
    const p=[...part.centre]
    const [sx,sz]=part.stretch??[1,1]
    const [u,v]=part.axis===1?[0,2]:[1,2]
    p[part.axis]+=along*scale
    p[u]+=Math.sin(a)*(radius*sx+gap)
    p[v]+=Math.cos(a)*(radius*sz+(part.swell?.(a,along)??0)+gap)
    return p
  }
  for(let r=0;r<rows;r++)for(let c=0;c<around;c++){
    const along=from+(to-from)*r/(rows-1),t=(along-part.from)/(part.to-part.from)
    into.points.push(...point(2*Math.PI*c/around,along,part.radius(t),part.scale))
    into.rows.push(chain(part,along))
  }
  for(let r=0;r+1<rows;r++)for(let c=0;c<around;c++){
    const a=base+r*around+c,b=base+r*around+(c+1)%around,d=a+around,e=b+around
    into.triangles.push(...(part.axis===1?[a,b,e,a,e,d]:[a,e,b,a,d,e]))
  }
  if(cap)for(const [r,along] of [[0,from],[rows-1,to]]){
    const centre=into.rows.length,p=[...part.centre]
    p[part.axis]+=along*part.scale
    into.points.push(...p)
    into.rows.push(chain(part,along))
    for(let c=0;c<around;c++){
      const a=base+r*around+c,b=base+r*around+(c+1)%around
      const out=[centre,b,a]
      into.triangles.push(...((r===0)!==(part.axis===0)?out:[centre,a,b]))
    }
  }
}
function person(build){
  const skin={points:[],triangles:[],rows:[]},closed=[]
  for(const part of [trunkPart(build),...limbs(build)]){
    const start=skin.triangles.length
    shell(skin,part,{from:part.from,to:part.to,rows:Math.round((part.to-part.from)/.02)+1,around:40,cap:true})
    closed.push([start,skin.triangles.length])
  }
  const {tall:k,hips}=build,joints=[0,.95*k,0, 0,1.18*k,0]
  for(const side of [1,-1])joints.push(side*hips,.89*k,0, side*hips,.5*k,0, side*hips,.1*k,0)
  for(const side of [1,-1])joints.push(side*.2*k,1.4*k,0, side*.45*k,1.4*k,0, side*.7*k,1.4*k,0)
  return {skin,closed,joints:Float32Array.from(joints)}
}
// A shirt with sleeves and trousers, this far from the skin, made on this build.
function clothes(build,gap){
  const cloth={points:[],triangles:[],rows:[]}
  shell(cloth,trunkPart(build),{from:.95,to:1.3,gap,rows:24,around:33})
  for(const part of limbs(build))shell(cloth,part,part.leg?{from:.2,to:.82,gap,rows:41,around:29}:
    {from:.23,to:.52,gap,rows:20,around:29})
  return cloth
}
function packed(rows){
  const width=2,joints=new Uint16Array(width*rows.length),weights=new Uint16Array(width*rows.length)
  rows.forEach((row,i)=>row.forEach(([joint,weight],k)=>{
    joints[width*i+k]=joint;weights[width*i+k]=Math.round(65535*weight)
  }))
  return {influences:width,indices:base64(joints),weights:base64(weights)}
}
function modelOf({skin,joints}){
  const positions=Float32Array.from(skin.points),rows=skin.rows
  const rotations=Float32Array.from(personJoints.flatMap(()=>[0,0,0,1]))
  const offsets=[0],jointIds=[],weights=[]
  for(const row of rows){
    for(const [joint,weight] of row){jointIds.push(joint);weights.push(weight)}
    offsets.push(jointIds.length)
  }
  return {positions,restPositions:positions,joints,restJoints:joints,rotations,restRotations:rotations,
    skin:{offsets:Uint32Array.from(offsets),jointIds:Uint32Array.from(jointIds),weights:Float64Array.from(weights)},
    skinMatrices:null,stature:170}
}
// Knees and elbows bent, and the trunk leaning forward.
const bends={spine:[1,0,0,.5],calf_l:[1,0,0,1.2],calf_r:[1,0,0,1.2],thigh_l:[1,0,0,-.9],
  thigh_r:[1,0,0,-.9],lowerarm_l:[0,1,0,-1.3],lowerarm_r:[0,1,0,1.3]}
function bent(model,skinRows,pose=bends){
  const at=j=>new Vector3().fromArray(model.restJoints,3*j)
  const world=[]
  personJoints.forEach((name,j)=>{
    const [x,y,z,angle]=pose[name]??[1,0,0,0],p=at(j)
    const local=new Matrix4().makeTranslation(p.x,p.y,p.z)
      .multiply(new Matrix4().makeRotationAxis(new Vector3(x,y,z),angle))
      .multiply(new Matrix4().makeTranslation(-p.x,-p.y,-p.z))
    world.push(j?world[jointParents[j]].clone().multiply(local):local)
  })
  const skinMatrices=new Float64Array(12*personJoints.length)
  const joints=model.restJoints.slice()
  world.forEach((m,j)=>{
    const e=m.elements
    skinMatrices.set([e[0],e[4],e[8],e[12], e[1],e[5],e[9],e[13], e[2],e[6],e[10],e[14]],12*j)
    at(j).applyMatrix4(m).toArray(joints,3*j)
  })
  const positions=model.restPositions.slice()
  skinRows.forEach((row,i)=>{
    const p=new Vector3(),x=new Vector3().fromArray(model.restPositions,3*i)
    for(const [joint,weight] of row)p.addScaledVector(x.clone().applyMatrix4(world[joint]),weight)
    p.toArray(positions,3*i)
  })
  return {...model,positions,joints,skinMatrices}
}
test('a weighted sleeve follows both arm poses on two wearers before and after reopening',()=>{
  const author=modelOf(person(builds.small)),cloth={points:[],triangles:[],rows:[]}
  shell(cloth,limbs(builds.small).find(part=>part.arm===1),{from:.23,to:.55,gap:.008,rows:17,around:24})
  const geometry={version:3,parts:[{region:'sleeve',positions:cloth.points.map(v=>1000*v),indices:cloth.triangles}],
    wearer:encodeWearer(author),
    skin:{version:1,joints:personJoints,bindJoints:Array.from(author.restJoints),...packed(cloth.rows)}}
  const wardrobe=createWardrobe()
  addGarment(wardrobe,'projectGarment',{geometry})
  const reopened=normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(wardrobe))))
  for(const build of Object.values(builds)){
    const wearer=person(build),model=modelOf(wearer)
    const body={jointNames:personJoints,parents:jointParents,triangles:Uint32Array.from(wearer.skin.triangles)}
    const poses=[.64,-1.14].map(angle=>bent(model,wearer.skin.rows,{upperarm_l:[0,0,1,angle]}))
    function sample({items:[item]}){
      const layer=createTailored(body,item,{identity:()=>model})
      const result=poses.map(frame=>{
        layer.update(frame,item,0)
        return layer.positions.slice()
      })
      layer.dispose()
      return result
    }
    const [raised,lowered]=sample(wardrobe)
    assert.deepEqual(sample(reopened),[raised,lowered])
    const y=model.restJoints[3*personJoints.indexOf('upperarm_l')+1]
    // The cuff travels with the arm, with no stretching along its rim.
    const cuff=points=>Array.from({length:24},(_,i)=>new Vector3().fromArray(points,3*(16*24+i)))
    assert.ok(cuff(raised).every(p=>p.y>y+.12))
    assert.ok(cuff(lowered).every(p=>p.y<y-.23))
    const widths=points=>cuff(points).slice(0,12).map((p,i)=>p.distanceTo(cuff(points)[i+12]))
    const down=widths(lowered)
    widths(raised).forEach((d,i)=>assert.ok(Math.abs(d-down[i])<1e-5))
  }
})

test('background refits use the latest pose, cancel old bodies and restore drag previews',async t=>{
  const original=globalThis.Worker,jobs=[]
  globalThis.Worker=class{
    postMessage(input){
      const data=structuredClone(input)
      if(data.restPositions)this.input.model.restPositions=data.restPositions
      else this.input=data
      jobs.push(this)
    }
    terminate(){this.stopped=true}
    finish(){this.onmessage({data:fitForPreview(this.input)})}
  }
  t.after(()=>{if(original)globalThis.Worker=original;else delete globalThis.Worker})
  const {set,item}=layered()
  let model=frameOf(set,set.model),updates=0
  const layer=createTailored(set.body,item,{identity:()=>model,backgroundFit:true,refresh:()=>updates++})
  const direct=createTailored(set.body,item,{identity:()=>model})
  layer.update(model,item,0)
  assert.ok(layer.refitting)
  await Promise.resolve()
  model=frameOf(set,reshaped(set.model,([x,y,z])=>[1.24*x,1.1*y,1.24*z]))
  layer.update(model,item,0)
  await Promise.resolve()
  assert.equal(jobs.length,2)
  assert.ok(jobs[0].stopped)
  jobs[0].finish()
  assert.equal(updates,0)
  const frame={...model,joints:model.joints.map((x,i)=>i%3===0?x+.13:x)}
  layer.update(frame,item,0)
  direct.update(frame,item,0)
  const delta=frame.positions.map((_,i)=>i%3===1?.1:0)
  for(const target of [layer,direct])target.previewSurface({delta,scale:.5})
  const shown=target=>target.group.children[0].geometry.attributes.position.array
  // Reused solver buffers must not drag the finished garment into an unrelated pose.
  frame.joints.fill(0)
  jobs[1].finish()
  assert.ok(!layer.refitting)
  assert.equal(updates,1)
  assert.deepEqual(layer.positions,direct.positions)
  assert.deepEqual(shown(layer),shown(direct))
  assert.notDeepEqual(shown(layer),layer.positions)
  model=frameOf(set,set.model)
  layer.update(model,item,0)
  await Promise.resolve()
  assert.equal(jobs[2],jobs[1])
  layer.dispose()
  assert.ok(jobs[2].stopped)
  jobs[2].finish()
  assert.equal(updates,1)
  direct.dispose()
})

// Share of the cloth vertices inside any closed part of the skin, and the
// greatest distance of such a vertex to the surface of that part.
function inside(cloth,positions,{skin,closed}){
  const parts=closed.map(([from,to])=>{
    const list=[]
    for(let f=from;f<to;f+=3)list.push(new Triangle(...[0,1,2].map(k=>
      new Vector3().fromArray(positions,3*skin.triangles[f+k]))))
    return list
  })
  const p=new Vector3(),a=new Vector3(),b=new Vector3(),c=new Vector3(),near=new Vector3()
  let count=0,deepest=0
  for(let i=0;i<cloth.length/3;i++){
    p.fromArray(cloth,3*i)
    let depth=0
    for(const part of parts){
      // The winding number of a closed surface around the point.
      let angle=0
      for(const t of part){
        a.copy(t.a).sub(p);b.copy(t.b).sub(p);c.copy(t.c).sub(p)
        const la=a.length(),lb=b.length(),lc=c.length()
        angle+=2*Math.atan2(a.dot(near.copy(b).cross(c)),la*lb*lc+a.dot(b)*lc+b.dot(c)*la+c.dot(a)*lb)
      }
      if(Math.abs(angle)<2*Math.PI)continue
      let least=Infinity
      for(const t of part)least=Math.min(least,t.closestPointToPoint(p,near).distanceTo(p))
      depth=Math.max(depth,least)
    }
    if(depth>1e-5)count++
    deepest=Math.max(deepest,depth)
  }
  return {share:count/(cloth.length/3),deepest}
}

for(const [from,to] of [['small','large'],['large','small']]){
  test('a whole outfit refitted from a '+from+' to a '+to+' body clears the skin at rest',t=>{
    const author=person(builds[from]),wearer=person(builds[to]),gap=.006
    const cloth=clothes(builds[from],gap),rest=modelOf(author),model=modelOf(wearer)
    const geometry={version:3,parts:[{region:'cloth',positions:cloth.points.map(v=>1000*v),indices:cloth.triangles}],
      wearer:encodeWearer({positions:rest.restPositions,joints:rest.restJoints,rotations:rest.restRotations}),
      skin:{version:1,joints:personJoints,bindJoints:Array.from(rest.restJoints),...packed(cloth.rows)}}
    const body={jointNames:personJoints,triangles:Uint32Array.from(wearer.skin.triangles),
      anchor:new Float32Array(model.restPositions.length)}
    const item=addGarment(createWardrobe(),'projectGarment',{geometry})
    let frame=model
    const layer=createTailored(body,item,{identity:()=>model})
    layer.update(frame,item,0)
    const report=(label,positions,cloth)=>{
      const {share,deepest}=inside(cloth,positions,wearer)
      t.diagnostic(label+': '+(100*share).toFixed(2)+'% of cloth vertices inside, deepest '+(1000*deepest).toFixed(2)+' mm')
      return {share,deepest}
    }
    const fitted=layer.positions.slice()
    const resting=report('refitted at rest',model.restPositions,fitted)
    // The author's cloth, left as it was, on the other body.
    report('not refitted at rest',model.restPositions,Float32Array.from(cloth.points))
    frame=bent(model,wearer.skin.rows)
    layer.update(frame,item,0)
    report('refitted in a bent pose',frame.positions,layer.positions)
    // For comparison: the same pose on the body of the author, nothing refitted.
    const own=createTailored({...body,triangles:Uint32Array.from(author.skin.triangles)},item,{identity:()=>rest})
    const posedRest=bent(rest,author.skin.rows)
    own.update(posedRest,item,0)
    const {share,deepest}=inside(own.positions,posedRest.positions,author)
    t.diagnostic('author in the same pose: '+(100*share).toFixed(2)+'% of cloth vertices inside, deepest '+(1000*deepest).toFixed(2)+' mm')
    assert.equal(resting.share,0)
    own.dispose()
    layer.dispose()
  })
}

// The formula for the rows of a small patch, written out plainly.
function plainRows(skin,points,used,X,body,model){
  const size=.02,{offsets,jointIds,weights}=model.skin,t=body.triangles
  const cells=new Map(),key=(x,y,z)=>x+' '+y+' '+z
  for(const i of new Set(t)){
    const k=key(...[0,1,2].map(a=>Math.floor(X[3*i+a]/size)))
    cells.set(k,[...cells.get(k)??[],i])
  }
  const area=new Float64Array(X.length/3)
  for(let f=0;f<t.length;f+=3){
    const a=3*t[f],b=3*t[f+1],c=3*t[f+2]
    const ux=X[b]-X[a],uy=X[b+1]-X[a+1],uz=X[b+2]-X[a+2],vx=X[c]-X[a],vy=X[c+1]-X[a+1],vz=X[c+2]-X[a+2]
    const third=Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)/6
    for(let k=0;k<3;k++)area[t[f+k]]+=third
  }
  const search=(x,y,z,r)=>{
    const near=[]
    for(let a=Math.floor((x-r)/size);a<=Math.floor((x+r)/size);a++)
      for(let b=Math.floor((y-r)/size);b<=Math.floor((y+r)/size);b++)
        for(let c=Math.floor((z-r)/size);c<=Math.floor((z+r)/size);c++)
          for(const i of cells.get(key(a,b,c))??[]){
            const d=Math.hypot(X[3*i]-x,X[3*i+1]-y,X[3*i+2]-z)
            if(d<=r)near.push([i,d])
          }
    return near
  }
  const joints=skin.joints.map(name=>body.jointNames.indexOf(name))
  const words=text=>new Uint16Array(Uint8Array.from(Buffer.from(text,'base64')).buffer)
  const ids=words(skin.indices),raw=words(skin.weights),n=skin.influences
  const scratch=new Float64Array(body.jointNames.length),wanted=new Set(used)
  const count=points.length/3,rowStart=new Uint32Array(count+1),rowIds=[],rowWeights=[]
  let largest=0,widest=0
  for(let v=0;v<count;v++){
    rowStart[v]=rowIds.length
    if(!wanted.has(v))continue
    const x=points[3*v],y=points[3*v+1],z=points[3*v+2]
    let least=Infinity
    for(let r=.01;r<.4&&least===Infinity;r*=1.6)for(const [,d] of search(x,y,z,r))if(d<least)least=d
    if(least===Infinity)continue
    const r=least*1.4+.03,near=search(x,y,z,r)
    largest=Math.max(largest,near.length);widest=Math.max(widest,r)
    for(let k=v*n;k<v*n+n;k++)scratch[joints[ids[k]]]+=raw[k]/65535
    let sum=0
    const start=rowIds.length
    for(const [i,d] of near){
      let alike=0,all=0
      for(let k=offsets[i];k<offsets[i+1];k++){
        all+=weights[k];alike+=Math.min(weights[k],scratch[jointIds[k]])
      }
      alike/=all||1
      const fall=1-(d/r)**2,weight=fall*fall*area[i]*(alike*alike+1e-4)
      if(weight>0){rowIds.push(i);rowWeights.push(weight);sum+=weight}
    }
    for(let k=v*n;k<v*n+n;k++)scratch[joints[ids[k]]]=0
    for(let k=start;k<rowWeights.length;k++)rowWeights[k]/=sum
  }
  rowStart[count]=rowIds.length
  return {largest,widest,rows:{rowStart,rowIds:Uint32Array.from(rowIds),rowWeights:Float32Array.from(rowWeights)}}
}

test('cloth near the skin is steered by exactly the rows of the plain formula',()=>{
  const author=person(builds.small),model=modelOf(author),X=model.restPositions
  const body={jointNames:personJoints,triangles:Uint32Array.from(author.skin.triangles)}
  // Up to 10 cm from the skin, on both sides of the change to the coarse search.
  for(const gap of [.006,.03,.07,.095]){
    const cloth=clothes(builds.small,gap),points=Float32Array.from(cloth.points)
    const used=Uint32Array.from(new Set(cloth.triangles))
    const skin={joints:personJoints,...packed(cloth.rows)}
    const plain=plainRows(skin,points,used,X,body,model)
    // Within the limit, or there is nothing to compare.
    assert.ok(plain.largest<=512,String(plain.largest))
    if(gap>.05)assert.ok(plain.widest>.1,String(plain.widest))
    const rows=steering(skin,points,used,X,body,model)
    // Name the first difference: a diff of so many rows never ends.
    for(const [name,expected] of Object.entries(plain.rows)){
      assert.equal(rows[name].length,expected.length,gap+' '+name)
      assert.equal(expected.findIndex((v,i)=>v!==rows[name][i]),-1,gap+' '+name)
    }
  }
})

test('far cloth over a dense skin is steered by a thinned patch, within the limits',()=>{
  const skin=mesh()
  tube(skin,0,{radius:skinRadius,from:0,to:1.6,step:.005})
  const set=character(['pelvis'],[0,.9,0],skin),X=set.model.restPositions
  for(const [points,limit] of [[96,512],[30000,400]]){
    const cloth=mesh()
    tube(cloth,0,{radius:skinRadius+.25,from:.8,to:1.2,step:.4/(points/columns-1)})
    const used=Uint32Array.from(new Set(cloth.triangles)),at=Float32Array.from(cloth.points)
    const {rowStart,rowIds,rowWeights,radius,area}=steering(garment(set,cloth).skin,at,used,X,set.body,set.model)
    assert.equal(used.length,points)
    assert.ok(rowIds.length<=1.25*limit*points,String(rowIds.length))
    let least=Infinity,most=0
    for(let v=0;v<points;v++){
      const size=rowStart[v+1]-rowStart[v]
      least=Math.min(least,size);most=Math.max(most,size)
    }
    assert.ok(least>.7*limit&&most<=1.25*limit,limit+': '+least+' to '+most)
    // Thinned over its whole width, and shared with the point beside it.
    const row=v=>rowIds.subarray(rowStart[v],rowStart[v+1])
    const distance=i=>Math.hypot(X[3*i]-at[0],X[3*i+1]-at[1],X[3*i+2]-at[2])
    assert.ok(Math.max(...Array.from(row(0),distance))>.34,String(Math.max(...Array.from(row(0),distance))))
    const beside=new Set(row(1)),shared=row(0).filter(i=>beside.has(i)).length
    assert.ok(shared>.85*row(0).length,shared+' of '+row(0).length)
    // Against the plain formula, only those near the threshold are lighter.
    const scales=Array.from(row(0),(i,k)=>rowWeights[rowStart[0]+k]/((1-(distance(i)/radius[0])**2)**2*area[i]))
      .filter((_,k)=>distance(row(0)[k])<.9*radius[0])
    const full=Math.max(...scales),light=scales.filter(s=>s<.95*full).length/scales.length
    assert.ok(light>.08&&light<.35,String(light))
  }
})

test('a dense patch which was thinned still raises its cloth',()=>{
  const skin=mesh()
  tube(skin,0,{radius:skinRadius,from:0,to:skinStep*(skinRows-1)})
  // A plate before the trunk with a vertex every 0.4 mm, so that the row of a
  // point holds only one in forty of its patch.
  const side=181,points=[],triangles=[]
  for(let i=0;i<side;i++)for(let j=0;j<side;j++)points.push(.0004*(i-90),1+.0004*(j-90),.13)
  for(let i=0;i+1<side;i++)for(let j=0;j+1<side;j++){
    const a=i*side+j,b=a+side
    triangles.push(a,b,b+1,a,b+1,a+1)
  }
  push(skin,points,triangles,0)
  const set=character(['pelvis'],[0,.9,0],skin)
  const cloth=mesh()
  push(cloth,[0,1,.132, .002,1,.132, 0,1.002,.132],[0,1,2],0)
  const {rowIds}=steering(garment(set,cloth).skin,Float32Array.from(cloth.points),[0,1,2],
    set.model.restPositions,set.body,set.model)
  assert.ok(rowIds.length<3*640,String(rowIds.length))
  const bump=(x,y)=>.006*Math.exp(-(x*x+(y-1)**2)/(2*.006**2))
  const {out}=fit(set,cloth,reshaped(set.model,([x,y,z])=>[x,y,z>.125?z+bump(x,y):z]))
  for(let i=0;i<3;i++){
    const height=out[3*i+2]-.13-bump(out[3*i],out[3*i+1])
    assert.ok(height>.0015,i+' '+height)
  }
})

// Hips, legs and arms which hang beside the hips. The hands are nine steps from
// the pelvis in the skeleton, the legs one and the waist helper has no skin.
const hipJoints=['pelvis','spine_01','spine_02','spine_03','spine_04','spine_05','clavicle_l','upperarm_l',
  'lowerarm_l','hand_l','clavicle_r','upperarm_r','lowerarm_r','hand_r','thigh_l','thigh_r','waist',
  'foot_l','foot_r']
const hipParents=Int16Array.of(-1,0,1,2,3,4,5,6,7,8,5,10,11,12,0,0,0,14,15)
const joint=name=>hipJoints.indexOf(name)
function hips(){
  const skin=mesh()
  tube(skin,joint('pelvis'),{radius:.17,from:.8,to:1.7})
  for(const [side,x] of [['l',1],['r',-1]]){
    tube(skin,joint('thigh_'+side),{radius:.07,from:.1,to:.8,x:.09*x})
    tube(skin,joint('hand_'+side),{radius:.045,from:.56,to:1.36,x:.44*x})
  }
  const at={pelvis:[0,.9,0],thigh_l:[.09,.8,0],thigh_r:[-.09,.8,0],hand_l:[.44,.6,0],hand_r:[-.44,.6,0]}
  const set=character(hipJoints,hipJoints.flatMap(name=>at[name]??[0,1,0]),skin)
  set.body.parents=hipParents
  return set
}
// A wide cone which hangs far out from the hips, between them and past the hands.
function skirt(owner='pelvis',{top=.38,hem=.52,step}={}){
  const cloth=mesh()
  tube(cloth,joint(owner),{radius:1,from:.4,to:1,step})
  for(let i=0;i<cloth.points.length;i+=3){
    const radius=top+(hem-top)*(1-cloth.points[i+1])/.6
    cloth.points[i]*=radius;cloth.points[i+2]*=radius
  }
  return cloth
}
const scaled=(x,y,z)=>p=>[x*p[0],y*p[1],z*p[2]]
// The greatest and the least ratio of the length of an edge to the authored one.
function stretch(points,out,triangles){
  let most=0,least=Infinity
  for(let f=0;f<triangles.length;f+=3)for(let k=0;k<3;k++){
    const a=triangles[f+k],b=triangles[f+(k+1)%3],ratio=distance(out,a,b)/distance(points,a,b)
    most=Math.max(most,ratio);least=Math.min(least,ratio)
  }
  return {most,least}
}

test('a wide skirt beside hanging arms keeps together on other bodies',()=>{
  const set=hips(),cloth=skirt()
  const {rowStart,rowIds,trust}=steering(garment(set,cloth).skin,Float32Array.from(cloth.points),
    [...new Set(cloth.triangles)],set.model.restPositions,set.body,set.model)
  // Points beyond the search, beside only the arms, and in reach of the hips.
  const sizes=Array.from(trust,(_,v)=>rowStart[v+1]-rowStart[v])
  assert.ok(sizes.includes(0))
  assert.ok(trust.some(t=>t>.1&&t<.9))
  // Some points whose nearest skin is an arm follow only the hips and legs.
  const X=set.model.restPositions,owner=set.model.skin.jointIds
  const arm=i=>hipJoints[owner[i]].startsWith('hand')
  const beside=Array.from(trust,(t,v)=>v).filter(v=>{
    if(!(trust[v]>0))return false
    let nearest=0,least=Infinity
    for(let i=0;i<owner.length;i++){
      const d=Math.hypot(X[3*i]-cloth.points[3*v],X[3*i+1]-cloth.points[3*v+1],X[3*i+2]-cloth.points[3*v+2])
      if(d<least){least=d;nearest=i}
    }
    return arm(nearest)&&!rowIds.subarray(rowStart[v],rowStart[v+1]).some(arm)
  })
  assert.ok(beside.length>0)
  for(const shape of [scaled(1.25,1.1,1.25),scaled(.8,.92,.8),scaled(1.5,1,1.3)]){
    const model=reshaped(set.model,shape)
    const {points,out}=fit(set,cloth,model)
    const {most,least}=stretch(points,out,cloth.triangles)
    assert.ok(most<2&&least>.5,least+' to '+most)
    // Where no skin is in reach, a joint without skin moves as its parent does.
    const waist=fit(set,skirt('waist'),model).out
    out.forEach((v,i)=>{if(!sizes[Math.floor(i/3)])assert.equal(waist[i],v)})
  }
})

// The points inside the trunk or a leg of hips() scaled by [x,y,z].
function insideHips(p,[x,y,z]){
  const step=2*Math.PI/columns
  const within=(px,pz,radius)=>{
    const a=(Math.atan2(px,pz)%step+step)%step
    return Math.hypot(px,pz)<radius*Math.cos(step/2)/Math.cos(a-step/2)-1e-5
  }
  let count=0
  for(let i=0;i<p.length;i+=3){
    const u=p[i]/x,h=p[i+1]/y,w=p[i+2]/z
    if(h>.8&&h<1.7&&within(u,w,.17)||h>.1&&h<.8&&(within(u-.09,w,.07)||within(u+.09,w,.07)))count++
  }
  return count
}
const normal=(p,[a,b,c])=>new Triangle(...[a,b,c].map(i=>new Vector3().fromArray(p,3*i))).getNormal(new Vector3())

test('cones which leave the hips beside hanging arms neither tear, fold nor sink in',()=>{
  const set=hips()
  for(const [top,hem] of [[.18,.52],[.25,.45]]){
    const cloth=skirt('pelvis',{top,hem}),geometry=garment(set,cloth)
    for(const shape of [[1.25,1.1,1.25],[.8,.92,.8],[1.5,1,1.3],[.9,.9,.9]]){
      const {points,out}=fit(set,cloth,reshaped(set.model,scaled(...shape)),geometry)
      const label=top+'-'+hem+' '+shape
      const {most,least}=stretch(points,out,cloth.triangles)
      assert.ok(most<2&&least>.5,label+': '+least+' to '+most)
      for(let f=0;f<cloth.triangles.length;f+=3){
        const corners=cloth.triangles.slice(f,f+3)
        assert.ok(normal(points,corners).dot(normal(out,corners))>0,label+': fold at '+corners)
      }
      assert.ok(insideHips(out,shape)<=insideHips(points,[1,1,1]),label)
    }
  }
})

// A trunk with a hand, far from it in the skeleton, beside it.
function handBeside(x,radius=.04){
  const skin=mesh()
  tube(skin,joint('pelvis'),{radius:skinRadius,from:0,to:1.6})
  tube(skin,joint('hand_l'),{radius,from:.6,to:1.4,x})
  const set=character(hipJoints,hipJoints.flatMap(()=>[0,.9,0]),skin)
  set.body.parents=hipParents
  return set
}
const rowsOf=(set,cloth)=>steering(garment(set,cloth).skin,Float32Array.from(cloth.points),
  [...new Set(cloth.triangles)],set.model.restPositions,set.body,set.model)
const covered=set=>{
  const count=set.model.restPositions.length/3
  return {count,bits:base64(new Uint8Array(Math.ceil(count/8)).fill(255))}
}

test('beside a hand a swelling of the trunk raises its cloth and the hand raises none',()=>{
  // The hand is 4 mm off the cloth, which is 8 mm off the trunk.
  const set=handBeside(.172),cloth=sleeve(.008)
  const {marked,trust}=rowsOf(set,cloth)
  // The point of the cloth at the side of the hand, 1 m high.
  const at=Math.round((1-.8)/skinStep)*columns+columns/4
  assert.equal(marked[at],1)
  assert.equal(trust[at],1)
  const geometry=garment(set,cloth),hidden=garment(set,cloth,covered(set))
  const difference=model=>{
    const {out}=fit(set,cloth,model,geometry),plain=fit(set,cloth,model,hidden).out
    return Math.hypot(...[0,1,2].map(a=>out[3*at+a]-plain[3*at+a]))
  }
  const swollen=reshaped(set.model,([x,y,z])=>{
    const r=Math.hypot(x,z)
    if(r>skinRadius+.001)return [x,y,z]
    const s=1+.012*Math.exp(-((x-r)**2+(y-1)**2+z*z)/(2*.02**2))/r
    return [x*s,y,z*s]
  })
  assert.ok(difference(swollen)>.001,String(difference(swollen)))
  // Only marked points call for no raise, so here only cloth right by the hand.
  const patch=mesh()
  push(patch,[.128,1,-.001, .128,1,.001, .128,1.002,0],[0,1,2],joint('pelvis'))
  assert.deepEqual(Array.from(rowsOf(set,patch).marked),[1,1,1])
  const bound=garment(set,patch),bare=garment(set,patch,covered(set))
  // The hand, moved 4 mm into the cloth. All rises a little too: a change of
  // skin which steers nothing alone would not refit the cloth at all.
  const into=()=>reshaped(set.model,([x,y,z])=>[x>.13?x-.008:x,y+.02,z])
  const unraised=()=>assert.deepEqual(fit(set,patch,into(),bound).out,fit(set,patch,into(),bare).out)
  unraised()
  // The skin weights of the body are rewritten in place for another body. The
  // binding keeps to those it was made with.
  set.model.skin.jointIds.fill(joint('pelvis'))
  unraised()
})

// Two influences for each vertex: first(v), and joint second(v) with share(v).
function blended(count,first,second,share){
  const jointIds=Uint16Array.from({length:2*count},(_,i)=>(i%2?second:first)(i>>1))
  const weights=Float64Array.from({length:2*count},(_,i)=>i%2?share(i>>1):1-share(i>>1))
  return {jointIds,weights}
}

// The cloth keeps its edges on other bodies.
function assertKept(set,cloth,skin,shapes){
  for(const shape of shapes){
    const {points,out}=fit(set,cloth,reshaped(set.model,scaled(...shape)),{...garment(set,cloth),skin})
    const {most,least}=stretch(points,out,cloth.triangles)
    assert.ok(most<2&&least>.5,shape+': '+least+' to '+most)
  }
}
// What steers the cloth changes less from row to row when the rows are closer,
// so it has no step. make(step) gives cloth with rows this far apart.
function assertGradual(set,make,clothSkin=(set,cloth)=>garment(set,cloth).skin){
  const jumps=[.02,.01].map(step=>{
    const cloth=make(step)
    const {trust,radius}=steering(clothSkin(set,cloth),Float32Array.from(cloth.points),
      [...new Set(cloth.triangles)],set.model.restPositions,set.body,set.model)
    // Where skin is in reach at all, or at least followed.
    const jump=(values,taken)=>Math.max(...Array.from(values.subarray(columns),
      (v,i)=>taken[i]&&taken[i+columns]?Math.abs(v-values[i]):0))
    return [jump(trust,radius),jump(radius,trust)]
  })
  for(const k of [0,1])assert.ok(jumps[1][k]<.75*jumps[0][k],k+': '+jumps[0][k]+' '+jumps[1][k])
}
// The skin of cloth whose points pass from the pelvis to a hand.
const toHands=(hand,share)=>(set,cloth)=>{
  const {jointIds,weights}=blended(cloth.owner.length,()=>joint('pelvis'),v=>joint(hand(cloth.points,v)),
    v=>share(cloth.points,v))
  return {...garment(set,cloth).skin,influences:2,indices:base64(jointIds),
    weights:base64(Uint16Array.from(weights,w=>Math.round(65535*w)))}
}

test('cloth weights which pass from the pelvis to the hands make no step',()=>{
  // Around a cone: from the pelvis at front and back to the hand of each side.
  const set=hips(),cloth=skirt()
  const around=toHands((p,v)=>p[3*v]<0?'hand_r':'hand_l',(p,v)=>Math.abs(p[3*v])/Math.hypot(p[3*v],p[3*v+2]))
  assertKept(set,cloth,around(set,cloth),[[1.25,1.1,1.25],[.8,.92,.8],[1.5,1,1.3],[.9,.9,.9]])
  // Along a sleeve of the trunk beside a hand, over 30 cm of its height.
  assertGradual(handBeside(.28),step=>{
    const sleeve=mesh()
    tube(sleeve,joint('pelvis'),{radius:.128,from:.7,to:1.3,step})
    return sleeve
  },toHands(()=>'hand_l',(p,v)=>Math.min(1,Math.max(0,(p[3*v+1]-.85)/.3))))
})

test('arm skin which passes from the pelvis to a hand makes no step',()=>{
  const set=hips(),{jointIds}=set.model.skin,X=set.model.restPositions,count=jointIds.length
  // Over 30 cm of the length of the arm.
  const blend=blended(count,v=>hipJoints[jointIds[v]].startsWith('hand')?joint('pelvis'):jointIds[v],
    v=>jointIds[v],v=>hipJoints[jointIds[v]].startsWith('hand')?Math.min(1,Math.max(0,(X[3*v+1]-.8)/.3)):0)
  set.model.skin={offsets:Uint32Array.from({length:count+1},(_,i)=>2*i),...blend}
  const make=step=>skirt('pelvis',{top:.25,hem:.45,step}),cloth=make()
  // Not on a much wider body: this arm counts as the skirt's own part and moves
  // far out there.
  assertKept(set,cloth,garment(set,cloth).skin,[[1.25,1.1,1.25],[.8,.92,.8],[.9,.9,.9]])
  assertGradual(set,make)
})

test('near cloth weighted half to the pelvis and half to a hand is trusted',()=>{
  const set=hips(),cloth=mesh()
  tube(cloth,joint('pelvis'),{radius:.178,from:.9,to:1.1})
  const n=cloth.owner.length,geometry=garment(set,cloth)
  const skin={...geometry.skin,influences:2,
    indices:base64(Uint16Array.from({length:2*n},(_,i)=>joint(i%2?'hand_l':'pelvis'))),
    weights:base64(Uint16Array.from({length:2*n},(_,i)=>i%2?32767:32768))}
  const {trust}=steering(skin,Float32Array.from(cloth.points),[...new Set(cloth.triangles)],
    set.model.restPositions,set.body,set.model)
  assert.ok(trust.every(t=>t===1),String(Math.min(...trust)))
})

test('cloth beside a hand with no skin of its own part in reach follows its joints',()=>{
  const set=handBeside(.8),cloth=mesh()
  tube(cloth,joint('pelvis'),{radius:.048,from:.8,to:1.2,x:.8})
  const {rowStart,trust,marked}=rowsOf(set,cloth)
  assert.equal(rowStart.at(-1),0)
  assert.ok(trust.every(t=>t===0))
  assert.ok(marked.every(m=>m===1))
  // The trunk rises and the hand does not: the cloth rises with the trunk.
  const {points,out}=fit(set,cloth,reshaped(set.model,([x,y,z])=>[x,x<.4?y+.05:y,z]))
  out.forEach((v,i)=>assert.ok(Math.abs(v-points[i]-(i%3===1?.05:0))<1e-6,i+' '+v))
})

test('a hand in the patch of an unmarked point leaves the rows of the plain formula',()=>{
  // Farther from the cloth than the trunk, but within the reach of the patch.
  const set=handBeside(.2),cloth=sleeve(.008)
  const points=Float32Array.from(cloth.points),used=[...new Set(cloth.triangles)]
  const skin=garment(set,cloth).skin,X=set.model.restPositions
  const plain=plainRows(skin,points,used,X,set.body,set.model).rows
  const {rowStart,rowIds,rowWeights,marked}=steering(skin,points,used,X,set.body,set.model)
  assert.ok(marked.every(m=>m===0))
  assert.ok(rowIds.some(i=>set.model.skin.jointIds[i]===joint('hand_l')))
  assert.deepEqual(rowStart,plain.rowStart)
  assert.deepEqual(rowIds,plain.rowIds)
  assert.deepEqual(rowWeights,plain.rowWeights)
})

test('a tiny weight on a joint of other parts causes no jump',()=>{
  const set=hips(),cloth=skirt(),n=cloth.owner.length,model=reshaped(set.model,scaled(1.25,1.1,1.25))
  const geometry=garment(set,cloth)
  const shared={...geometry,skin:{...geometry.skin,influences:2,
    indices:base64(Uint16Array.from({length:2*n},(_,i)=>i%2?joint('hand_l'):joint('pelvis'))),
    weights:base64(Uint16Array.from({length:2*n},(_,i)=>i%2?7:65528))}}
  const plain=fit(set,cloth,model,geometry).out,out=fit(set,cloth,model,shared).out
  out.forEach((v,i)=>assert.ok(Math.abs(v-plain[i])<.001,i+' '+v+' '+plain[i]))
})

test('the skirt stays on the body of its author and follows the skin of its joint',()=>{
  const set=hips(),cloth=skirt(),geometry=garment(set,cloth),X=set.model.restPositions
  const own=fit(set,cloth,reshaped(set.model,p=>p),geometry)
  assert.equal(own.out,own.points)
  // Skin of the hips above the reach of every patch of the skirt.
  const high=([x,y,z])=>[x,y,y>1.5?z+.05:z]
  const {rowIds}=steering(geometry.skin,own.points,[...new Set(cloth.triangles)],X,set.body,set.model)
  assert.ok(rowIds.every(i=>X[3*i+1]<1.5))
  const {points,out}=fit(set,cloth,reshaped(set.model,high),geometry)
  assert.notEqual(out,points)
  // The hem, which only the joint moves.
  assert.ok(out[2]-points[2]>.005,String(out[2]-points[2]))
})

test('the drag preview moves the whole skirt to about where it settles',()=>{
  const set=hips(),cloth=skirt(),geometry=garment(set,cloth),model=reshaped(set.model,scaled(1.1,1.06,1.1))
  const {out:settled}=fit(set,cloth,model,geometry)
  const delta=model.restPositions.map((v,i)=>v-set.model.restPositions[i])
  const shown=Float32Array.from(cloth.points)
  assert.ok(followWearer(geometry,delta,1,shown))
  for(let i=0;i<shown.length;i+=3){
    const moved=Math.hypot(...[0,1,2].map(a=>shown[i+a]-cloth.points[i+a]))
    const off=Math.hypot(...[0,1,2].map(a=>shown[i+a]-settled[i+a]))
    assert.ok(moved>.02&&off<.015,i/3+' moved '+moved+' off '+off)
  }
})

test('cloth which follows its joints calls for no raise of the skin under it',()=>{
  const set=hips(),count=set.model.restPositions.length/3
  // Over the hips a layer of the hand, and under it one which is sunk and calls for nothing.
  const cloth=mesh()
  tube(cloth,joint('pelvis'),{radius:.169,from:.9,to:1.1})
  const own=cloth.owner.length
  tube(cloth,joint('hand_l'),{radius:.172,from:.9,to:1.1})
  const model=reshaped(set.model,([x,y,z])=>Math.abs(x)<.2?bumped(.012)([x,y,z]):[x,y,z])
  const hidden={count,bits:base64(new Uint8Array(Math.ceil(count/8)).fill(255))}
  const {out}=fit(set,cloth,model),unraised=fit(set,cloth,model,garment(set,cloth,hidden)).out
  assert.deepEqual(out.slice(0,3*own),unraised.slice(0,3*own))
})

test('near cloth with weights on main joints is trusted over skin on helper joints',()=>{
  // Each leg: thigh, two twist helpers one below the other, calf and its helper.
  const names=['pelvis','thigh_l','thigh_twist_01_l','thigh_twist_02_l','calf_l','calf_twist_01_l','foot_l',
    'thigh_r','thigh_twist_01_r','thigh_twist_02_r','calf_r','calf_twist_01_r','foot_r']
  const parents=Int16Array.of(-1,0,1,2,1,4,4,0,7,8,7,10,10)
  const skin=mesh(),cloth=mesh()
  for(const [side,x] of [['l',.12],['r',-.12]]){
    const id=name=>names.indexOf(name+'_'+side)
    tube(skin,id('thigh_twist_02'),{radius:.07,from:.5,to:.9,x})
    tube(skin,id('calf_twist_01'),{radius:.05,from:.1,to:.48,x})
    // The whole leg of the cloth hangs on the pelvis, its lower part on the calf.
    tube(cloth,0,{radius:.078,from:.5,to:.88,x})
    tube(cloth,id('calf'),{radius:.058,from:.12,to:.46,x})
  }
  const at=names.flatMap((name,i)=>[i<7?.12:-.12,name==='pelvis'?.95:.6,0])
  const set=character(names,at,skin)
  const model=reshaped(set.model,([x,y,z])=>[1.2*x,1.05*y,1.3*z])
  const body={...set.body,parents}
  const {trust}=steering(garment(set,cloth).skin,Float32Array.from(cloth.points),[...new Set(cloth.triangles)],
    set.model.restPositions,body,set.model)
  assert.ok(trust.every(t=>t===1))
  // Exactly as without a skeleton, where all skin is trusted.
  assert.deepEqual(fit({...set,body},cloth,model).out,fit(set,cloth,model).out)
})

test('an equal copy of a garment keeps its binding, among the last four',()=>{
  const set=trunk(),cloth=sleeve(.008),geometry=garment(set,cloth)
  let reads=0
  // Only binding reads the skin weights of the body.
  const skin=new Proxy(set.model.skin,{get(target,key){reads++;return target[key]}})
  const model={...reshaped(set.model,([x,y,z])=>[1.1*x,y,1.1*z]),skin}
  const bound=(g,c=cloth)=>{
    reads=0
    const {out}=fit(set,c,model,g)
    return {out,again:reads>0}
  }
  const first=bound(geometry)
  assert.ok(first.again)
  const clone=structuredClone(geometry)
  const second=bound(clone)
  assert.ok(!second.again)
  assert.deepEqual(second.out,first.out)
  // The drag preview finds the binding under the copy.
  const delta=new Float32Array(set.model.restPositions.length).fill(.1)
  assert.ok(followWearer(clone,delta,1,new Float32Array(cloth.points.length)))
  // Other cloth, covered skin or weights bind again.
  const count=set.model.restPositions.length/3
  const hidden={count,bits:base64(new Uint8Array(Math.ceil(count/8)).fill(255))}
  // As many covered vertices, but others.
  const half={count,bits:base64(new Uint8Array(Math.ceil(count/8)).fill(15))}
  const others=[[garment(set,cloth,hidden),cloth],[garment(set,cloth,half),cloth],[geometry,sleeve(.009)],
    [{...geometry,skin:{...geometry.skin,weights:base64(new Uint16Array(cloth.owner.length).fill(32768))}},cloth],
    [geometry,{...cloth,triangles:cloth.triangles.slice(3)}]]
  for(const [g,c] of others)assert.ok(bound(structuredClone(g),c).again)
  // Four newer ones have pushed the first one out.
  assert.ok(bound(structuredClone(geometry)).again)
})
