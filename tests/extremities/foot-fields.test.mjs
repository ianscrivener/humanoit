import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector2,Vector4} from 'three'
import {bindKneel} from '../../src/dynamics/kneel-contact.js'
import {normals} from '../../src/math/mesh.js'
import {updateFootFinish} from '../../src/extremities/foot-skin.js'
import {checkedFootDetail,createFootDetail} from '../../src/extremities/foot-detail.js'

// Small synthetic material patches, in millimetres. No package required.
function patch(points,left,triangles=[],nails=[],rig={}){
  const anchor=Float32Array.from(points.flat(),v=>v*.001)
  const body={anchor,triangles,nailMask:Uint8Array.from(points,(_,i)=>nails.includes(i)),...rig}
  const buffer=n=>({array:new Float32Array(points.length*n)})
  const attributes={footField:buffer(4),footVein:buffer(4),footStyle:buffer(4),footRelief:buffer(4)}
  const mesh={geometry:{attributes}}
  const layer=createFootDetail({body,mesh,settings:{left}})
  const pressure=new Float32Array(points.length)
  function sample(positions=anchor.slice(),load=0,time=0){
    layer.update({positions,pressure:pressure.fill(load),time})
    const fields=points.map((_,i)=>attributes.footField.array.slice(4*i,4*i+4))
    const ridges=points.map((_,i)=>attributes.footRelief.array[4*i])
    return {fields,ridges,positions}
  }
  return {attributes,layer,anchor,sample}
}

test('foot normal scratch alternates between displacement and the wider shading ring',()=>{
  const points=[[130,35,72],[125,48,81],[136,53,80],[133,212,53],[141,228,50],[139,232,60]]
  const faces=[0,1,2,2,1,3,3,1,4,3,4,5]
  const {anchor,sample,layer}=patch(points,{tendon:100},faces)
  const out=anchor.slice(),posed=anchor.slice()
  for(const shift of [0,.008,-.002,0]){
    posed.set(anchor)
    posed[4]+=shift
    const source=normals(posed,faces)
    sample(posed)
    layer.shade(posed,source,out)
    assert.notDeepEqual(out,source)
    assert.deepEqual(out,normals(posed,faces))
  }
})

test('vein style uses neutral legacy defaults, validates ranges and clears per-side data',()=>{
  const prior=checkedFootDetail({left:{veins:50}}).left
  assert.deepEqual([prior.pattern,prior.branches,prior.veinRelief,prior.veinColor,prior.tendonFlex],[0,100,100,100,0])
  const {attributes,layer}=patch([[138,44,99],[-138,44,99],[128,240,92],[136,25,200]],
    {pattern:180,branches:-20,veinRelief:125,veinColor:160},[],[3])
  const style=attributes.footStyle
  assert.equal(style.needsUpdate,true)
  assert.deepEqual([...style.array.slice(0,4)],[1,0,1.25,1.5])
  assert.ok(!style.array.slice(4).some(Boolean))
  style.needsUpdate=false
  layer.dispose()
  assert.equal(style.needsUpdate,true)
  assert.ok(!style.array.some(Boolean))
})

test('tip, knuckle and sole warmth can change independently of pigment and contact',()=>{
  const points=[[141,10,207],[140,21,182],[135,3,42]]
  for(const [i,key] of ['tipWarmth','knuckleWarmth','soleWarmth'].entries()){
    const {sample}=patch(points,{warmth:0,[key]:i===2?-90:90})
    const {fields}=sample()
    assert.ok(fields[i][0]*(i===2?-1:1)>.8)
    for(const [j,f] of fields.entries())if(i!==j)assert.ok(Math.abs(f[0])<.1)
    const pressed=sample(undefined,.8,.03).fields
    assert.ok(pressed[i][0]<fields[i][0])
    assert.equal(pressed[i][1],fields[i][1])
    assert.deepEqual(sample(undefined,0,1).fields,fields)
  }
})

test('compressing one toe base activates the matching instep tendon',()=>{
  const {sample,anchor}=patch([[133,37,130],[140,21,174],[199,37,89],[206,21,133],[132,62,89],[171,62,88]],
    {tendonFlex:100})
  const baseline=sample().ridges
  const extension=anchor.slice()
  extension[5]-=.007
  const raised=sample(extension).ridges
  assert.ok(raised[4]>baseline[4]*1.25)
  assert.ok(Math.abs(raised[5]-baseline[5])<.001)
  const flexion=anchor.slice()
  flexion[5]+=.006
  assert.ok(sample(flexion).ridges[4]<baseline[4]*.85)
})

test('relief, strain and vascular shading are invariant to vertex order',()=>{
  const points=[[138,43,145],[144,43,145],[138,43,151],[144,43,151]]
  function run(order){
    const {sample,attributes}=patch(order.map(i=>points[i]),{tendonFlex:90},
      [0,2,1,1,2,3].map(i=>order.indexOf(i)))
    const {positions,fields,ridges}=sample()
    return points.map((_,k)=>{
      const i=order.indexOf(k)
      return [positions.slice(i*3,i*3+3),fields[i],ridges[i],attributes.footVein.array[i*4+3]]
    })
  }
  assert.deepEqual(run([0,1,2,3]),run([3,2,1,0]))
})

test('local lightness and saturation fade up the ankle and exclude nails and the other foot',()=>{
  const points=[[140,20,182],[139,180,0],[140,202,0],[-140,20,182],[140,20,200]]
  const {sample,attributes,layer}=patch(points,{lightness:-50,saturation:25},[],[4])
  sample()
  const field=attributes.footRelief.array
  assert.deepEqual([...field.slice(2,4)],[-.5,.25])
  assert.ok(field[6]>-.5&&field[6]<0)
  assert.ok(field[7]>0&&field[7]<.25)
  assert.ok(!field.slice(8).some(Boolean))
  layer.dispose()
  assert.ok(!field.some(Boolean))
})

test('dorsal padding softens tendon and vein relief without shifting the opposite foot',()=>{
  const points=[[138,50,91],[151,51,96],[143,49,95],[-138,50,91]]
  const settings={veins:93,veinRelief:100,tendon:120}
  const bare=patch(points,settings,[0,1,2]),soft=patch(points,{...settings,cushion:70},[0,1,2])
  const a=bare.sample(),b=soft.sample()
  assert.ok(b.ridges[0]>0&&b.ridges[0]<a.ridges[0])
  assert.ok(soft.attributes.footStyle.array[2]<bare.attributes.footStyle.array[2])
  assert.deepEqual(b.positions.slice(-3),a.positions.slice(-3))
})

test('periungual flush follows adjacent skin and leaves the plate and distant skin unchanged',()=>{
  const points=[[136,25,190],[138,25,190],[136,25,193],[136,26,202]]
  const sample=cuticleWarmth=>patch(points,{cuticleWarmth},[0,1,2,1,2,3],[0]).sample().fields
  const plain=sample(0),pink=sample(50)
  assert.ok(pink[1][0]>plain[1][0]&&pink[2][0]>plain[2][0])
  assert.deepEqual(pink[0],plain[0])
  assert.deepEqual(pink[3],plain[3])
})

test('long extensor paths reach the five toe bases without adding veins or changing the other foot',()=>{
  const points=[[135,27,171],[160,26,162],[176,26,150],[191,22,142],[204,18,137]]
  const vertices=points.flatMap(([x,y,z])=>[[x,y,z],[x,y,z+1],[x+1,y,z],[-x,y,z]])
  const faces=points.flatMap((_,i)=>[4*i,4*i+1,4*i+2])
  const settings={muscle:0,bone:0,achilles:0,tendon:100}
  const original=patch(vertices,settings,faces)
  const extended=patch(vertices,{...settings,toeExtensors:100},faces)
  const before=original.sample(),after=extended.sample()
  assert.deepEqual(original.attributes.footVein.array,extended.attributes.footVein.array)
  assert.deepEqual(before.fields,after.fields)
  for(let j=1;j<after.positions.length;j+=12){
    assert.ok(after.positions[j]>before.positions[j]+.0002)
    assert.equal(after.positions[j+9],before.positions[j+9])
  }
})

test('the outer ridge, ankle hollow and local blush have independent controls',()=>{
  const points=[[197,26,102],[197,26,103],[198,26,102],[157,82,45],[157,82,46],[158,82,45],[132,42,131]]
  const faces=[0,1,2,3,4,5]
  const off={tendon:0,bone:0,muscle:0,achilles:0,warmth:0,veins:0}
  const {positions,fields}=patch(points,off,faces).sample()
  const shape=patch(points,{...off,outerSweep:100,ankleHollow:100},faces).sample()
  assert.ok(shape.positions[1]>positions[1]+.001)
  assert.ok(shape.positions[10]<positions[10]-.001)
  assert.deepEqual(shape.fields,fields)
  const tint=patch(points,{...off,medialWarmth:55,outerFlush:-55},faces).sample()
  assert.deepEqual(tint.positions,positions)
  assert.ok(tint.fields[0][0]<-.15&&tint.fields[6][0]>.3)
  assert.ok(Math.abs(tint.fields[3][0])<.001)
})

test('motion lifts the matching extended path and preserves a neighbouring tendon at rest',()=>{
  const points=[[133,37,130],[140,21,174],[199,37,89],[206,21,133],
    [129,42,131],[129,42,132],[130,42,131],[201,21,122],[201,21,123],[202,21,122]]
  const {sample,anchor}=patch(points,{toeExtensors:100,tendonFlex:100},[4,5,6,7,8,9])
  const original=sample().positions
  const curled=anchor.slice()
  curled[5]-=.007
  const moved=sample(curled).positions
  assert.ok(moved[13]>original[13]+.0004)
  assert.equal(moved[22],original[22])
})

test('ankle definition raises the front rim and leaves a recess behind it without tinting the skin',()=>{
  const points=[[159,83,30],[159,83,31],[160,83,30],[163,76,18],[163,76,19],[164,76,18]]
  const faces=[0,1,2,3,4,5]
  const base={bone:0,achilles:0,muscle:0,tendon:0}
  const plain=patch(points,base,faces).sample()
  const lean=patch(points,{...base,ankleRidge:85},faces).sample()
  const padded=patch(points,{...base,ankleRidge:85,cushion:100},faces).sample()
  assert.ok(lean.positions[1]>plain.positions[1]+.001)
  assert.ok(lean.positions[10]<plain.positions[10]-.001)
  assert.ok(padded.positions[1]<lean.positions[1])
  assert.ok(padded.positions[10]>lean.positions[10])
  assert.deepEqual(plain.fields,lean.fields)
})

test('matte and undertone have neutral defaults and do not leak between sides or projects',()=>{
  const uniform=new Vector4()
  const finish=settings=>updateFootFinish(uniform,settings).toArray()
  assert.deepEqual(finish(checkedFootDetail({left:{veins:60}})),[0,0,0,0])
  assert.deepEqual(finish({left:{matte:50,rose:-25},right:{matte:75,rose:25}}),[.5,-.25,.75,.25])
  assert.deepEqual(finish({right:{matte:120,rose:-120}}),[0,0,1,-1])
  assert.deepEqual(finish(),[0,0,0,0])
  const toes=new Vector2()
  updateFootFinish(uniform,{left:{toeMatte:39},right:{toeMatte:127}},toes)
  assert.deepEqual(toes.toArray(),[.39,1])
  assert.deepEqual(uniform.toArray(),[0,0,0,0])
  updateFootFinish(uniform,null,toes)
  assert.deepEqual(toes.toArray(),[0,0])
})

test('tendon lightness follows relief, tissue depth and contact independently of shape and veins',()=>{
  const points=[[129,42,131],[129,42,132],[130,42,131],[110,42,131],[-129,42,131]]
  const measure=(settings,load=0)=>{
    const {sample,attributes}=patch(points,{toeExtensors:100,tendon:100,tendonLight:100,...settings},[0,1,2])
    const {positions}=sample(undefined,load)
    return {positions,tone:points.map((_,i)=>attributes.footRelief.array[i*4+2]),veins:attributes.footVein.array}
  }
  const off=measure({tendonLight:0}),lean=measure({}),padded=measure({cushion:100})
  assert.deepEqual(lean.positions,off.positions)
  assert.deepEqual(lean.veins,off.veins)
  assert.ok(lean.tone[0]>padded.tone[0]&&padded.tone[0]>0)
  assert.ok(lean.tone[3]<.005)
  assert.equal(lean.tone[4],0)
  assert.deepEqual(measure({tendon:0}).tone,off.tone)
  assert.deepEqual(measure({},1).tone,off.tone)
})

test('only an active plate receives skin tone beneath the rim, and removing it clears the field',()=>{
  const {attributes,anchor,layer}=patch([[137,25,190],[-137,25,190]],{nailOcclusion:80,cuticleWarmth:60},[],[0,1])
  const {footField,footRelief,footVein}=attributes
  const positions=anchor.slice()
  layer.update({positions,digits:{left:{toePlates:100}}})
  assert.ok(footField.array[0]>0&&footRelief.array[2]<0)
  assert.deepEqual(positions,anchor)
  assert.ok(!footField.array.slice(4).some(Boolean)&&!footVein.array.some(Boolean))
  layer.update({positions,digits:{toePlates:100,left:{toePlates:0}}})
  assert.ok(!footField.array.some(Boolean)&&!footRelief.array.some(Boolean))
  layer.update({positions,digits:{toePlates:100}})
  layer.dispose()
  assert.ok(!footField.array.some(Boolean)&&!footRelief.array.some(Boolean))
})

test('long tendons stop where the skin turns down between adjacent toe roots',()=>{
  const wall=[[197,14,132],[197,14,133],[197,17,132]]
  const top=[[202,19,131],[202,19,132],[203,19,131]]
  const {sample,anchor}=patch([...wall,...top],{
    muscle:0,bone:0,achilles:0,outerSweep:140,tendon:150,toeExtensors:100
  },[0,1,2,3,4,5])
  const {positions}=sample()
  assert.deepEqual([...positions.slice(0,9)],[...anchor.slice(0,9)])
  assert.ok(positions[10]>anchor[10]+.0002)
})

test('toe complexion follows all helper weights and fades across the web without coloring the opposite foot',()=>{
  const rig={
    jointNames:['foot_l','indextoe_01_l','indextoe_02_half_l','middletoe_02_l','indextoe_02_r'],
    offsets:[0,1,3,5,6,7,8],jointIds:[0,1,2,2,3,3,4,3],weights:[1,.25,.75,.25,.75,1,1,1]
  }
  const points=[[145,23,148],[158,23,183],[165,19,171],[173,19,180],[-158,23,183],[175,19,183]]
  const local={warmth:0,indextoeLightness:32,indextoeWarmth:-12,middletoeLightness:-16,middletoeWarmth:20}
  const {sample,attributes,layer,anchor}=patch(points,local,[],[5],rig)
  const check=pos=>{
    const {fields}=sample(pos)
    assert.deepEqual(fields.map(v=>Math.round(100*v[0])),[0,-12,12,20,0,0])
    assert.deepEqual(points.map((_,i)=>Math.round(100*attributes.footRelief.array[i*4+2])),[0,32,-4,-16,0,0])
  }
  check()
  const shifted=anchor.slice()
  shifted[3]+=.016
  check(shifted)
  layer.dispose()
  assert.equal(attributes.footRelief.array.some(Boolean),false)
  const {left}=checkedFootDetail({left:{indextoeWarmth:85,indextoeLightness:-80,tipSmoothness:101}})
  assert.deepEqual([left.indextoeWarmth,left.indextoeLightness,left.littletoeLightness,left.tipSmoothness],[75,-50,0,100])
})

test('pad lightness stops at the dorsal plate and follows the original toe when curled',()=>{
  const rig={
    jointNames:['bigtoe_02_l','indextoe_02_l','bigtoe_02_r'],
    offsets:[0,1,2,3,4,5,6],jointIds:[0,0,0,0,1,2],weights:[1,1,1,1,1,1]
  }
  const points=[[142,7,205],[142,15,205],[142,22,205],[142,7,185],[160,7,199],[-142,7,205]]
  const {sample,attributes,anchor}=patch(points,{bigtoePadLightness:-80},[],[],rig)
  const check=p=>{
    sample(p)
    const tone=points.map((_,i)=>Math.round(attributes.footRelief.array[i*4+2]*100))
    assert.deepEqual(tone,[-80,-40,0,0,0,0])
  }
  check()
  const lifted=anchor.slice()
  lifted[1]+=.04;lifted[2]-=.035
  check(lifted)
})

test('fractional nail weights preserve the underlying pad through the edge of a raised plate',()=>{
  const points=Array.from({length:4},()=>[142,7,205])
  const {attributes,anchor,layer}=patch(points,{
    lightness:-40,bigtoePadLightness:-60,nailOcclusion:75,bigtoeWarmth:15
  },[],[],{
    nailMask:new Float32Array([0,.0002,.5,1]),jointNames:['bigtoe_02_l'],
    offsets:[0,1,2,3,4],jointIds:[0,0,0,0],weights:[1,1,1,1]
  })
  layer.update({positions:anchor.slice(),digits:{toePlates:100}})
  const tone=points.map((_,i)=>attributes.footRelief.array[4*i+2])
  assert.ok(Math.abs(tone[0]-tone[1])<.001)
  assert.ok(Math.abs(attributes.footField.array[0]-attributes.footField.array[4])<.001)
  assert.ok(Math.abs(tone[3]+.51)<.0001)
  assert.ok(Math.abs(tone[2]-(tone[0]+tone[3])/2)<.0001)
  layer.update({positions:anchor.slice(),digits:{toePlates:0}})
  assert.equal(attributes.footRelief.array[6],0)
})

test('the lateral hollow and shoulder move in opposite directions with no added blush',()=>{
  const points=[[171,46,28],[171,46,29],[172,46,28],[189,24,58],[189,24,59],[190,24,58],
    [-171,46,28],[-171,46,29],[-172,46,28]]
  const faces=[0,1,2,3,4,5,6,8,7]
  const off={tendon:0,bone:0,muscle:0,achilles:0,veins:0}
  const original=patch(points,off,faces).sample()
  const lean=patch(points,{...off,lateralChannel:100},faces)
  const soft=patch(points,{...off,lateralChannel:100,cushion:75},faces).sample()
  const {positions,fields}=lean.sample()
  assert.ok(positions[1]<original.positions[1]-.0009)
  assert.ok(positions[10]>original.positions[10]+.0002)
  assert.ok(positions[1]<soft.positions[1]&&soft.positions[1]<original.positions[1])
  assert.ok(positions[10]>soft.positions[10]&&soft.positions[10]>original.positions[10])
  assert.deepEqual(fields,original.fields)
  assert.deepEqual(positions.slice(18),original.positions.slice(18))
  assert.deepEqual(lean.sample(lean.anchor.slice(),1).positions,original.positions)
})

test('tone blend height fades local color without changing ankle shape or vein location',()=>{
  const points=[[131,54,34],[134,153,38],[132,181,36]]
  const get=toneHeight=>{
    const cfg={lightness:-60,saturation:-20,toneHeight,ankleRidge:70,tendonLight:0}
    const {attributes,layer,sample}=patch(points,cfg,[0,1,2])
    const {positions}=sample()
    const relief=Array.from(attributes.footRelief.array)
    const vein=Array.from(attributes.footVein.array)
    layer.dispose()
    return {positions,relief,vein}
  }
  const legacy=get(undefined),local=get(170)
  assert.deepEqual(legacy,get(200))
  assert.deepEqual(legacy.positions,local.positions)
  assert.deepEqual(legacy.vein,local.vein)
  assert.deepEqual(legacy.relief.slice(0,4),local.relief.slice(0,4))
  assert.ok(local.relief[6]>legacy.relief[6]&&local.relief[6]<0)
  assert.ok(legacy.relief[10]<0&&legacy.relief[11]<0)
  assert.ok(local.relief[10]===0&&local.relief[11]===0)
})

test('dorsal joint detail is opt-in, per toe and per foot, and clears on a skin change',()=>{
  const source=checkedFootDetail({
    left:{indextoeJointRelief:88,littletoeJointRelief:-3},
    right:{bigtoeJointRelief:110,middletoeJointRelief:17,ringtoeJointRelief:49}
  })
  const pairs=Array.from({length:5},()=>new Vector2())
  const set=detail=>updateFootFinish(new Vector4(),detail,new Vector2(),pairs)
  set(source)
  assert.deepEqual(pairs.map(v=>v.toArray()),[[0,1],[.88,0],[0,.17],[0,.49],[0,0]])
  set(null)
  assert.ok(pairs.every(v=>v.lengthSq()===0))
  set(checkedFootDetail({left:{veins:72}}))
  assert.ok(pairs.every(v=>v.lengthSq()===0))
})

test('a seated heel keeps its clearance under a broad thigh face and recovers on release',()=>{
  const triangles=[0,1,2,0,2,3,0,3,1,4,6,5]
  const {anchor,layer}=patch([
    [128,104,-41],[98,74,-41],[158,74,-41],[128,134,-41],
    [98,610,0],[158,610,0],[128,670,0]
  ],{achilles:100},triangles)
  const body={anchor,triangles,jointNames:['thigh_l','calf_l','foot_l']}
  const seat=bindKneel(body,{positions:anchor,joints:[.1,.9,0,.1,.48,0,.1,.08,0]},'l')
  function lift(y){
    const positions=Float32Array.from([
      .128,.09,-.42,.098,.09,-.39,.158,.09,-.39,.128,.09,-.45,
      .098,y,-.39,.158,y,-.39,.128,y,-.45
    ])
    const seatMask=new Float32Array(7)
    seat({positions,joints:[.1,.2,-.38,.1,.05,0,.1,.05,-.4],seatMask},1,true)
    const before=positions[1]
    layer.update({positions,seatMask})
    assert.ok(positions[1]<Math.min(positions[13],positions[16],positions[19]))
    return positions[1]-before
  }
  const free=lift(.11)
  assert.ok(free>.001)
  assert.equal(lift(.089),0)
  assert.ok(lift(.0915)>0&&lift(.0915)<free)
  assert.equal(lift(.11),free)
})
