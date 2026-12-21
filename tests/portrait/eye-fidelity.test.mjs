import test from 'node:test'
import assert from 'node:assert/strict'
import {Color,ShaderLib,Vector3} from 'three'
import {checkedPair,defaultEyes,editedPair,eyeMatches} from '../../src/portrait/creator-eyes.js'
import {materialPreset,readMaterialPreset,applyMaterialPreset} from '../../src/portrait/eye-settings.js'
import {cornea,portableEye,lids} from '../../src/portrait/cornea.js'
import {scleraTint} from '../../src/portrait/sclera.js'
import {eyeChannels} from '../../src/portrait/eye-motion.js'

test('automatic sclera tint follows linear and UI skin colors without modifying the stored custom color',()=>{
  const s={bUseCustomTint:false,Tint:[.2,.4,.6,1]}
  const tint=skin=>scleraTint(s,{skin,faceFidelity:true})
  const fair=tint('#ffe9db'),deep=tint('#44251d')
  assert.deepEqual(tint(new Color('#ffe9db')),fair)
  assert.ok(deep.every((v,i)=>v>0&&v<fair[i]&&fair[i]<=1))
  assert.ok(deep[0]>deep[2])
  assert.deepEqual(scleraTint(s,{skin:'#44251d'}),[1,1,1])
  assert.deepEqual(tint(undefined),[1,1,1])
  s.bUseCustomTint=true
  for(const skin of ['#ffe9db','#44251d'])assert.deepEqual(tint(skin),[.2,.4,.6])
  assert.deepEqual(s.Tint,[.2,.4,.6,1])
})

test('shared fidelity edits change only the specified fields and survive asymmetric preset transfer',()=>{
  const old=structuredClone(defaultEyes)
  for(const eye of Object.values(old))delete eye.Iris.Relief
  const original=checkedPair(old)
  assert.equal(original.EyeRight.Iris.Relief,1)
  const a=editedPair(original,'right','Iris',{Relief:0,IrisPattern:'Iris004'})
  const b=editedPair(a,'left','Iris',{Relief:2})
  const c=editedPair(b,'right','Sclera',{bUseCustomTint:true,Tint:[.21,.37,.76,1]})
  const d=editedPair(c,'both','Pupil',{Feather:.76},true)
  const target={}
  applyMaterialPreset(target,readMaterialPreset(JSON.stringify(materialPreset({eyeSource:'creator',creatorEyes:d},'Pair'))))
  assert.deepEqual(target.creatorEyes,d)
  const {EyeLeft:left,EyeRight:right}=target.creatorEyes
  assert.equal(left.Pupil.Feather,.76)
  assert.equal(right.Pupil.Feather,.76)
  assert.deepEqual(right.Iris,a.EyeRight.Iris)
  assert.deepEqual(right.Sclera,c.EyeRight.Sclera)
  assert.equal(left.Iris.Relief,2)
  assert.equal(eyeMatches(original,editedPair(original,'left','Iris',{Relief:0})),false)
  assert.throws(()=>editedPair(original,'left','Iris',{Relief:-1}))
  assert.deepEqual(original,defaultEyes)
})

test('blink sampling follows an in-place pose and portable normals preserve the live eye textures',()=>{
  const anchor=new Float32Array(3*24049)
  for(const [index,id] of lids[1][0].entries())anchor.set([.015+index*.0014,1.615,.11],3*id)
  const {material,update}=cornea({anchor},1,new Vector3(.032,1.60983,.0948))
  const shader={...ShaderLib.standard,uniforms:{}}
  material.onBeforeCompile(shader)
  let portable
  try{
    update({})
    assert.equal(portableEye(material),null)
    const options={faceFidelity:true}
    update(options)
    const lid=shader.uniforms.eyeLids.value
    const first=lid[32]
    for(const id of lids[1][0])anchor[3*id+1]-=.008
    update(options)
    assert.ok(Math.abs(first-lid[32]-8)<.001)
    const pixels=material.map.image.data.slice()
    portable=portableEye(material)
    const {mat}=portable
    assert.notEqual(mat,material)
    assert.notEqual(mat.map,material.map)
    assert.ok(mat.map.image.data.every((v,i)=>i%4===3?v===255:v===pixels[i]))
    assert.ok(mat.normalMap.image.data.some((v,i)=>i%4===0&&Math.abs(v-128)>5))
    assert.deepEqual(material.map.image.data,pixels)
    update({})
    assert.equal(portableEye(material),null)
  }finally{portable?.dispose();material.map.dispose();material.dispose()}
})

test('a partial rig keeps a usable glance and blink without writing missing channels',()=>{
  const base=[.2,.1,.3,.6]
  const step=eyeChannels(['eyeLookLeftL','eyeLookRightL','eyeBlinkL','other'],base)
  const frame=step({x:.5,y:0,blink:.4})
  assert.ok(Math.abs(frame[1]-.25)<1e-6)
  assert.ok(Math.abs(frame[2]-.58)<1e-6)
  assert.equal(frame[3],.6)
  assert.equal(Object.hasOwn(frame,-1),false)
  assert.deepEqual(base,[.2,.1,.3,.6])
})

test('globe UVs keep front placement, spread grazing samples and hide the second iris on the back',async()=>{
  const {globeUV,diameter}=await import('../../src/portrait/iris.js')
  const origin=new Vector3(.03,1.61,.093)
  const xyz=[]
  const radius=diameter/2000
  for(let i=0;i<=160;i++){
    const a=i*Math.PI/180
    xyz.push(origin.x+radius*Math.sin(a),origin.y,origin.z+radius*Math.cos(a))
  }
  const uv=globeUV(xyz,origin,true)
  const projected=globeUV(xyz,origin,false)
  assert.deepEqual(uv.slice(0,80),projected.slice(0,80))
  assert.ok(uv[180]-uv[178]>.0005)
  assert.ok(uv.every(v=>v>=0&&v<=1))
  assert.ok(projected[320]<.75&&uv[320]>.93)
})

test('the corneal waterline uses projected lower margins after the weld and pose',async()=>{
  const {lidRims,projectEyeMargins}=await import('../../src/portrait/cornea.js')
  const anchor=new Float32Array(3*24049)
  for(const [j,id] of lidRims[1].entries())anchor.set([.015+j*.0016,1.603,.11],3*id)
  const {material,update}=cornea({anchor},1,new Vector3(.032,1.60983,.0948))
  const shader={...ShaderLib.standard,uniforms:{}}
  material.onBeforeCompile(shader)
  try{
    update({faceFidelity:true})
    const line=shader.uniforms.eyeLids.value
    const before=line[33]
    const visible=anchor.slice()
    for(const id of lidRims[1])visible[3*id+1]+=.0018
    projectEyeMargins(material,visible)
    assert.ok(Math.abs(line[33]-before-1.8)<.001)
    update({faceFidelity:true,eyeWetness:44})
    assert.ok(Math.abs(line[33]-before-1.8)<.001)
    update({})
    assert.equal(line[33],before)
  }finally{material.map.dispose();material.dispose()}
})

test('portable corneas preserve opaque fallback and constrain light transmission to the iris',()=>{
  const {material,update}=cornea({anchor:new Float32Array(3*24049)},1,new Vector3())
  const exports=[]
  const save=(value)=>{
    update({faceFidelity:true,eyeWetness:value,eyeIrisDepth:value})
    const out=portableEye(material)
    exports.push(out)
    return out.mat
  }
  try{
    const dry=save(0),wet=save(100)
    assert.equal(wet.isMeshPhysicalMaterial,true)
    assert.equal(wet.transparent,false)
    assert.equal(wet.opacity,1)
    assert.equal(wet.metalness,0)
    assert.ok(wet.normalScale.x>0&&wet.normalScale.x<1)
    assert.ok(wet.clearcoatRoughness<wet.roughness)
    assert.ok(wet.clearcoat>dry.clearcoat&&wet.clearcoatRoughness<dry.clearcoatRoughness)
    assert.ok(wet.transmission>0&&wet.transmission<.25&&wet.ior>1)
    assert.ok(wet.thickness>dry.thickness&&wet.thickness<.005)
    const {width:n,data}=wet.transmissionMap.image
    const sample=x=>4*(Math.floor(.455*n)*n+Math.floor(x*n))
    assert.equal(data[sample(.49)],0)
    assert.ok(data[sample(.65)]>200)
    assert.equal(data[sample(.94)],0)
    assert.ok(wet.thicknessMap.image.data[sample(.49)+1]>wet.thicknessMap.image.data[sample(.65)+1])
    assert.deepEqual(save(100).transmissionMap.image.data,data)
    let count=0
    wet.transmissionMap.addEventListener('dispose',()=>count++)
    exports.splice(1,1)[0].dispose()
    assert.equal(count,1)
  }finally{for(const out of exports)out.dispose();material.map.dispose();material.dispose()}
})

test('pupils react to studio light without changing the saved dilation, iris or vessel placement',async()=>{
  const {irisEditor}=await import('../../src/portrait/iris.js')
  const editor=irisEditor(1),look={faceFidelity:true,eyePupil:40,eyeColor:'#85aed1'}
  const {data,width:n}=editor.map.image
  const opening=(power,settings={})=>{
    editor.update({...look,keyPower:power,ambientPower:power,fillPower:power,...settings})
    let width=0
    for(let k=Math.floor(n*.486)+n*Math.floor(n*.455);k<data.length/4&&data[4*k]<=15;k++)width++
    return width
  }
  try{
    const base=opening(100),source=data.slice(),dim=opening(10),bright=opening(200)
    assert.ok(dim>base+5&&bright<base-5)
    assert.deepEqual(data.slice(0,4*n*70),source.slice(0,4*n*70))
    for(const settings of [{eyePupilResponse:0},{faceFidelity:false}]){
      assert.equal(opening(10,settings),base)
      assert.deepEqual(data,source)
    }
    assert.equal(opening(100,{exposure:-2}),base)
    assert.deepEqual(data,source)
  }finally{editor.dispose();editor.map.dispose()}
})

test('pupil sensitivity survives asymmetric transfer and older optical presets',()=>{
  for(const options of [{},{eyeSource:'creator',creatorEyes:defaultEyes}]){
    const preset=materialPreset({...options,eyeSides:{left:{eyePupilResponse:0},right:{eyePupilResponse:95}}},'Asymmetric')
    const target={}
    applyMaterialPreset(target,readMaterialPreset(preset))
    assert.equal(target.eyePupilResponse,0)
    assert.equal(target.eyeSides.right.eyePupilResponse,95)
    delete preset.left.eyePupilResponse
    assert.equal(readMaterialPreset(preset).left.eyePupilResponse,60)
    preset.left.eyePupilResponse=-1
    assert.throws(()=>readMaterialPreset(preset))
  }
})

test('project and face imports validate explicitly set pupil responses and keep old looks sparse',async()=>{
  const {project}=await import('../../src/app/models.js')
  const {normalizeProject,checkedRecipe}=await import('../../src/app/storage.js')
  const {captureFace}=await import('../../src/app/face-recipe.js')
  const source=project('neutral')
  assert.equal(Object.hasOwn(normalizeProject(source).look,'eyePupilResponse'),false)
  source.look.faceFidelity=true
  for(const bad of [-1,101,'bad',{},null]){
    source.look.eyePupilResponse=bad
    assert.throws(()=>normalizeProject(source),/Pupil light response/)
    assert.throws(()=>checkedRecipe(captureFace(source)),/Pupil light response/)
  }
  source.look.eyePupilResponse=0
  source.look.eyeSides={right:{eyePupilResponse:100}}
  const result=checkedRecipe(captureFace(source))
  assert.equal(result.look.eyePupilResponse,0)
  assert.equal(result.look.eyeSides.right.eyePupilResponse,100)
})
