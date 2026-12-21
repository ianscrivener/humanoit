import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {dentalEnvelope} from '../../src/head/dental-envelope.js'
import {dentalSettings} from '../../src/portrait/head-properties.js'
import {dentition} from '../../src/portrait/dentition.js'
import {portableDentition} from '../../src/studio/enamel-export.js'
import {buildDentition} from '../../src/head/dentition.js'

function mouth(){
  const teeth=new Float64Array(27)
  const jaws=[1.55,1.526].map((y,i)=>{
    teeth.set([-.024,y,.079,.024,y,.079,0,y,.111],9*i)
    return {ids:[3*i,3*i+1,3*i+2],width:.048,depth:.032,inverse:new T.Matrix4().makeTranslation(0,-y,-.111).elements}
  })
  teeth.set([-.004,1.54,.10,.004,1.54,.10,0,1.542,.101],18)
  const toothUV=new Float32Array(18).fill(.5)
  return {layout:{jaws,teethBase:teeth.slice(),teeth:new Uint16Array([6,7,8]),toothUV},teeth,
    anchor:new Float32Array(12105*3),dentition:{}}
}

test('lip support follows the actual lower jaw and leaves the open aperture clear',()=>{
  const head=mouth(),closed=dentalEnvelope(head)
  assert.ok(closed(.004,1.54)>.112)
  assert.ok(closed(.004,1.531)>.108)
  for(let j=10;j<18;j+=3)head.teeth[j]-=.015
  const open=dentalEnvelope(head)
  assert.equal(open(.004,1.531),-Infinity)
  assert.equal(open(.004,1.54),closed(.004,1.54))
  assert.ok(open(.004,1.516)>.108)
  assert.equal(dentalEnvelope({})(0,1.54),-Infinity)
})

test('oral finish round trips, rejects invalid channels and keeps old documents sparse',()=>{
  const values={OralWetness:0,EnamelGloss:1,TongueColor:[.6,.3,.2,1]}
  const legacy=dentalSettings({})
  for(const key of Object.keys(values))assert.equal(legacy[key],undefined)
  const restored=dentalSettings(JSON.parse(JSON.stringify(dentalSettings(values))))
  assert.deepEqual(restored,{...legacy,...values})
  assert.notEqual(restored.TongueColor,values.TongueColor)
  for(const bad of [{OralWetness:2},{EnamelGloss:-.001},{TongueColor:[0,0,0]}]){
    assert.throws(()=>dentalSettings(bad))
  }
})

test('white plaque tint still deposits a stain, isolated from gum and tongue edits',()=>{
  const head=mouth(),group=new T.Group()
  head.layout.toothUV[15]=.385
  head.layout.toothUV[17]=.2
  const view=dentition(group,head)
  function paint(values,faceFidelity=true){
    view.update(head,{faceFidelity,creatorDental:dentalSettings(values)})
    return group.children[0].geometry.attributes.color.array.slice()
  }
  const clean=paint({}),g=group.children[0].geometry
  const {gums,wall}=g.userData.dental.arches[0],tongue=clean.length-9
  const wet=T.MathUtils.smoothstep(head.layout.toothUV[15],.368,.42)
  assert.deepEqual(clean.slice(-6),new Float32Array([.044+.226*wet,.004+.067*wet,.005+.063*wet,.044,.004,.005]))
  const stained=paint({PlaqueAmount:1})
  assert.ok(stained.slice(0,3*gums).some((c,i)=>c<clean[i]*.8))
  assert.deepEqual(stained.slice(3*gums,3*wall),clean.slice(3*gums,3*wall))
  assert.deepEqual(stained.slice(tongue),clean.slice(tongue))
  const tint=paint({TongueColor:[.5,1,.25,1]})
  assert.deepEqual(tint.slice(0,tongue),clean.slice(0,tongue))
  assert.equal(tint[tongue],clean[tongue]*.5)
  assert.deepEqual(tint.slice(-3),clean.slice(-3))
  assert.deepEqual(paint({PlaqueAmount:1,TongueColor:[.5,1,.25,1]},false),clean)
  assert.equal(g.userData.dental.finish,undefined)
  assert.deepEqual(paint({}),clean)
  view.dispose()
})

test('gloss and wetness independently reach the shader and portable roughness atlas',()=>{
  const head=mouth(),group=new T.Group(),view=dentition(group,head)
  const mesh=group.children[0]
  const shader={uniforms:{},vertexShader:T.ShaderLib.physical.vertexShader,fragmentShader:T.ShaderLib.physical.fragmentShader}
  mesh.material.onBeforeCompile(shader)
  function sample(EnamelGloss,OralWetness,faceFidelity=true){
    view.update(head,{faceFidelity,creatorDental:dentalSettings({EnamelGloss,OralWetness})})
    const copy=mesh.geometry.clone(),baked=portableDentition(copy,mesh.material)
    const {data,width,height}=baked.mat.roughnessMap.image
    const pixel=y=>data[(width*Math.round(y*height)+width/2)*4+1]
    const result=[pixel(.27),pixel(.62),pixel(.88)]
    baked.dispose();copy.dispose()
    return result
  }
  const dry=sample(0,0),glossy=sample(1,0)
  const u=shader.uniforms.oralFinish.value
  assert.ok(u.x>0&&u.y<0)
  assert.ok(glossy[0]<dry[0]-30)
  assert.deepEqual(glossy.slice(1),dry.slice(1))
  const wet=sample(0,1)
  assert.ok(u.x<0&&u.y>0)
  assert.equal(wet[0],dry[0])
  assert.ok(wet[1]<dry[1]-30&&wet[2]<dry[2]-30)
  sample(0,1,false)
  assert.equal(u.x,0)
  assert.equal(u.y,0)
  view.dispose()
})

test('automation edits dental materials on a locked rig without changing geometry or expression',async()=>{
  const {controlCatalog,setControls}=await import('../../src/automation/controls-catalog.js')
  const ctx={
    s:{engine:'epic',digits:{left:{},right:{}},detail:{},layers:[],rig:{version:1,mode:'joints'},
      look:{shade:'wire',skin:'#f8a050'},head:{values:{},teeth:{},expression:{smile:.4},rawExpression:{}}},
    body:{controls:[],head:{controls:[],expressions:[],rawControls:[],teethControls:[]}}
  }
  const {look,head}=ctx.s,original=structuredClone(head)
  assert.ok(!controlCatalog(ctx).has('dental.OralWetness'))
  let commits=0
  ctx.edit=write=>{commits++;write()}
  setControls(ctx,[{id:'dental.OralWetness',value:.94},{id:'appearance.faceFidelity',value:1}])
  assert.equal(commits,1)
  assert.equal(look.creatorDental.OralWetness,.94)
  const entries=controlCatalog(ctx)
  for(const [id,value] of [['OralWetness',.94],['EnamelGloss',.15],['TongueColor.r',154],['TongueColor.b',34],['PlaqueAmount',.28]]){
    const entry=entries.get('dental.'+id)
    assert.equal(entry.info.readOnly,false)
    entry.write(value)
  }
  assert.equal(look.shade,'studio')
  assert.deepEqual(head,original)
  assert.equal(look.creatorDental.PlaqueAmount,.28)
  assert.equal(look.creatorDental.EnamelGloss,.15)
  assert.equal(controlCatalog(ctx).get('dental.TongueColor.r').info.value,154)
  assert.equal(controlCatalog(ctx).get('dental.TongueColor.b').info.value,34)
})

test('support depth varies continuously as lips slide across crowns',()=>{
  const sample=dentalEnvelope(mouth())
  for(const y of [1.532,1.534,1.538,1.542]){
    let previous=sample(0,y)
    for(let i=1;i<460;i++){
      const z=sample(.00005*i,y)
      assert.ok(Math.abs(z-previous)<.00021,'depth jumped over 0.21 mm at '+i*.05+' mm')
      previous=z
    }
  }
})

test('saved finish, variation and expression survive project and face document loading',async()=>{
  const {normalizeProject}=await import('../../src/app/storage.js')
  const {faceDocument,parseFace,applyFace}=await import('../../src/precision/document.js')
  const head={teeth:{variation:1,wear:.55},expression:{smile:.45}}
  const creatorDental=dentalSettings({OralWetness:0,EnamelGloss:1,TongueColor:[.6,.3,.2,1],PlaqueAmount:.53})
  const look={faceFidelity:true,creatorDental}
  const project=normalizeProject(JSON.parse(JSON.stringify({preset:'neutral',head,look})))
  const doc=JSON.parse(JSON.stringify(faceDocument(project.head,project.look)))
  const restored={look:{}}
  applyFace(restored,parseFace(doc,{hasIdentity:()=>true,neutral(){}}))
  for(const item of [project,restored]){
    assert.deepEqual(item.look.creatorDental,creatorDental)
    assert.equal(item.look.faceFidelity,true)
    assert.deepEqual(item.head.teeth,head.teeth)
    assert.equal(item.head.expression.smile,.45)
  }
})

test('continuous dental variation approaches every knot on the solved surface, including endpoints',()=>{
  const cache={}
  for(let i=0;i<=8;i++){
    const at=variation=>buildDentition({variation},cache).positions
    const left=at(Math.max(0,i/8-.0001)),right=at(Math.min(1,i/8+.0001))
    assert.ok(left.some((v,j)=>v!==right[j]))
    assert.ok(left.every((v,j)=>Math.abs(v-right[j])<.00001),'discontinuous variation at '+i/8)
  }
})

test('animated arch transforms, shading normals and culling match a full mesh update across identity edits',async()=>{
  const {normals}=await import('../../src/math/mesh.js')
  const {posedJaws}=await import('../../src/head/dental-frame.js')
  const {restDentition}=await import('../../src/head/dental-envelope.js')
  const head=mouth(),group=new T.Group(),view=dentition(group,head),mesh=group.children[0]
  const point=new T.Vector3(),teeth=head.teeth
  for(const angle of [0,.12,.22,.12,0]){
    const a=new T.Matrix4().makeRotationX(angle)
    head.teeth=teeth.slice()
    for(let j=9;j<teeth.length;j+=3){
      point.fromArray(teeth,j).sub(new T.Vector3(0,1.56,.025)).applyMatrix4(a)
      point.x*=1+.025*angle
      point.add(new T.Vector3(0,1.56,.025)).toArray(head.teeth,j)
    }
    if(angle===.22)head.dentition={wear:.37,narrow:.46}
    view.update(head,{faceFidelity:true})
    const g=mesh.geometry,p=g.attributes.position.array
    const shape=restDentition(head),jaws=posedJaws(head,head.teeth,shape)
    const expected=p.slice()
    for(const [i,{start,end}] of shape.arches.entries()){
      for(let j=3*start;j<3*end;j+=3)point.fromArray(shape.positions,j).applyMatrix4(jaws[i]).toArray(expected,j)
    }
    assert.deepEqual(p,expected)
    assert.deepEqual(g.attributes.normal.array,normals(p,g.index.array))
    const bounds=g.boundingSphere.clone(),box=g.boundingBox?.clone()
    g.computeBoundingSphere()
    assert.deepEqual(bounds,g.boundingSphere)
    g.computeBoundingBox()
    if(box)assert.deepEqual(box,g.boundingBox)
  }
  view.dispose()
})

test('the export rig carries sliding bite clearance in model space and leaves neutral unchanged',async()=>{
  const {biteTransfer}=await import('../../src/rig/dental-transfer.js')
  const {posedJaws,jawMatrix}=await import('../../src/head/dental-frame.js')
  const {restDentition}=await import('../../src/head/dental-envelope.js')
  const head=mouth()
  head.faceFidelity=true
  const solve=biteTransfer(head)
  const rest=restDentition(head)
  const world=new T.Matrix4().makeRotationZ(.7).scale(new T.Vector3(1.1,1.1,1.1)).setPosition(.24,.52,.16)
  const rotation=new T.Matrix3().setFromMatrix4(world)
  const target=new Float32Array(head.teeth.length)
  for(const [x,z] of [[0,0],[.008,0],[0,.007],[0,0]]){
    const teeth=head.teeth.slice()
    for(let j=9;j<18;j+=3){teeth[j]+=x;teeth[j+2]+=z}
    const vector=new T.Vector3()
    for(let j=0;j<teeth.length;j+=3)vector.fromArray(teeth,j).applyMatrix4(world).toArray(target,j)
    const measured=solve(target,world)
    const wanted=new T.Vector3().setFromMatrixPosition(posedJaws(head,teeth,rest)[1])
      .sub(vector.setFromMatrixPosition(jawMatrix(head.layout.jaws[1],teeth))).applyMatrix3(rotation)
    if(x||z)assert.ok(wanted.length()>.0005)
    else assert.equal(wanted.length(),0)
    assert.ok(measured.distanceTo(wanted)<.000001)
  }
})

test('opening the jaw forms a soft tongue groove and leaves the shut pose unchanged',async()=>{
  const {tongueFit}=await import('../../src/head/tongue-fit.js')
  const {posedJaws}=await import('../../src/head/dental-frame.js')
  const {restDentition}=await import('../../src/head/dental-envelope.js')
  const head=mouth(),width=21,count=6+width*2
  const raw=new Float64Array(count*3)
  raw.set(head.teeth.subarray(0,18))
  head.layout.toothUV=new Float32Array(count*2).fill(.53)
  const faces=[]
  for(let j=0;j<width;j++){
    const i=6+j
    for(let k=0;k<2;k++)raw.set([.001*(j-10),1.549,.088+k*.003],3*(i+k*width))
    if(j>0)faces.push(i-1,i,i+width,i+width,i+width-1,i-1)
  }
  head.layout.teeth=new Uint16Array(faces)
  const shape=restDentition(head)
  const sample=(drop,faceFidelity)=>{
    const teeth=raw.slice()
    for(let j=10;j<teeth.length;j+=3)teeth[j]-=drop
    const jaws=posedJaws(head,teeth,shape)
    const fit=tongueFit({...head,faceFidelity},teeth,jaws,shape)
    return Array.from({length:width},(_,i)=>fit(new T.Vector3(),6+i))
  }
  const {biteTransfer}=await import('../../src/rig/dental-transfer.js')
  const points=raw.slice()
  for(let k=10;k<points.length;k+=3)points[k]-=.022
  const solve=biteTransfer({...head,teeth:raw,faceFidelity:true})
  const fitted=sample(.022,true)
  solve(points,new T.Matrix4())
  assert.deepEqual(points.subarray(0,9),raw.subarray(0,9))
  for(let i=0;i<width;i++)assert.ok(fitted[i].distanceTo(new T.Vector3().fromArray(points,3*(6+i)))<1e-6)
  assert.deepEqual(sample(0,true),sample(0,false))
  const flat=sample(.022,false),groove=sample(.022,true)
  assert.ok(groove[10].y<flat[10].y-.001)
  assert.ok(groove[10].y<groove[15].y-.0005)
  assert.ok(groove.every((v,j)=>v.distanceTo(flat[j])<.006))
})
