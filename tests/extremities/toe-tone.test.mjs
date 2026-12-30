import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {toes} from '../../src/extremities/controls.js'
import {nailTransmission} from '../../src/extremities/nail-contact.js'
import {beds,nailBeds} from '../../src/epic/digits.js'
import {syncToePlates,disposeToePlates} from '../../src/extremities/toe-plates.js'

// Uniform grids on ten flat nail beds, with one joint per grid.
function fixture(){
  const body={nailBeds,engine:'epic',anchor:[],jointNames:[],jointBase:[],jointRotation:[],offsets:[],jointIds:[],nailMask:[]}
  for(const sign of [1,-1])for(const toe of toes){
    const id=body.jointNames.length
    body.jointNames.push(toe+'_02_'+(sign===1?'l':'r'))
    body.jointBase.push(0,0,0)
    body.jointRotation.push(0,0,0,1)
    const [lo,hi,x,r]=beds[toe+'_02']
    for(const u of [-.6,0,.6])for(const v of [-.5,0,.5]){
      body.anchor.push(sign*(lo+(v+1)*(hi-lo)*.5)*.001,0,(x*sign+u*r)*.001)
      body.offsets.push(body.jointIds.length)
      body.jointIds.push(id)
      body.nailMask.push(1)
    }
  }
  const mesh=new T.Mesh()
  const m={restPositions:body.anchor,positions:body.anchor,digits:{toePlates:100}}
  function sync(look){
    syncToePlates({body,mesh,m,look})
    return mesh.children[0].children
  }
  return {sync,mesh,m}
}

test('local tone follows skin on the plate and cuticle and keeps geometry and applied polish intact',()=>{
  const {sync,mesh}=fixture()
  const look={skin:'#ce9684',nailTint:0}
  const [left,,,,,right]=sync(look)
  const attr=left.geometry.attributes.color,base=attr.array.slice()
  const untouched=right.geometry.attributes.color.array.slice()
  const toned={...look,footDetail:{left:{lightness:-100}}}
  assert.equal(sync(toned)[0],left)
  for(const i of [0,base.length-3])assert.equal(attr.array[i],base[i]*.5)
  assert.deepEqual(right.geometry.attributes.color.array,untouched)
  const version=attr.version
  sync(toned)
  assert.equal(attr.version,version)
  toned.footDetail.left.saturation=-100
  sync(toned)
  assert.ok(attr.array[0]-attr.array[2]<(base[0]-base[2])*.5)
  const polish={nailTint:100,nailColor:'#624586'}
  sync({...toned,...polish})
  const painted=attr.array.slice(0,3)
  sync({...look,...polish})
  assert.deepEqual(attr.array.slice(0,3),painted)
  sync(look)
  assert.deepEqual(attr.array,base)
  disposeToePlates(mesh)
})

test('a matte finish softens the free margin without darkening the bed or changing positive gloss',()=>{
  const {sync,mesh,m}=fixture()
  const color=gloss=>{
    m.digits.toePlateGloss=gloss
    return sync({skin:'#af735e',nailTint:0})[0].geometry.attributes.color.array.slice()
  }
  const base=color(0),matte=color(-50)
  assert.deepEqual(color(50),base)
  assert.deepEqual(matte.slice(0,3),base.slice(0,3))
  assert.ok(Math.max(...matte)<Math.max(...base))
  disposeToePlates(mesh)
})

test('natural nail margins pick up skin and only the exposed tip turns ivory',()=>{
  const {sync,mesh}=fixture()
  const [plate]=sync({skin:'#ac7967',nailTint:0})
  const {position,color,normal}=plate.geometry.attributes
  // Find the four boundaries of the enamel on the flat synthetic bed.
  const top=Array.from(new Set(plate.geometry.index.array.slice(0,plate.geometry.groups[0].count)))
  const extreme=weight=>top.reduce((a,b)=>weight(a)>weight(b)?a:b)
  const tip=extreme(i=>position.getY(i)),root=extreme(i=>-position.getY(i))
  const sides=[1,-1].map(sign=>extreme(i=>sign*position.getX(i)))
  assert.ok(color.getY(tip)>color.getY(0)*1.5)
  for(const i of [root,...sides]){
    assert.ok(color.getY(i)<color.getY(0))
    assert.ok(normal.getZ(i)>.6)
  }
  const paint={skin:'#ac7967',nailTint:100,nailColor:'#832050'}
  sync(paint)
  const coat=color.array.slice()
  sync({...paint,skin:'#f0decd'})
  for(const i of [tip,root,...sides]){
    assert.deepEqual(color.array.slice(i*3,i*3+3),coat.slice(i*3,i*3+3))
  }
  disposeToePlates(mesh)
})

test('the matte control broadens both enamel and clearcoat highlights',()=>{
  const {sync,mesh,m}=fixture()
  const samples=[-50,-25,0,25,50].map(gloss=>{
    m.digits.toePlateGloss=gloss
    const {roughness,clearcoat,clearcoatRoughness}=sync({nailTint:48})[0].material[0]
    return {roughness,clearcoat,clearcoatRoughness}
  })
  for(let i=1;i<samples.length;i++){
    assert.ok(samples[i].roughness<samples[i-1].roughness)
    assert.ok(samples[i].clearcoatRoughness<samples[i-1].clearcoatRoughness)
    assert.ok(samples[i].clearcoat>=samples[i-1].clearcoat)
  }
  assert.ok(samples[0].clearcoat<.03)
  disposeToePlates(mesh)
})

test('warm contact shading stays in the nail recess and follows the selected foot',()=>{
  const {sync,m,mesh}=fixture()
  const look={skin:'#be9681',nailTint:26}
  const [plate,,,,,other]=sync(look)
  const {position,color}=plate.geometry.attributes
  const original=color.array.slice(),right=other.geometry.attributes.color.array.slice()
  const recess={...look,footDetail:{left:{nailOcclusion:90}}}
  assert.equal(sync(recess)[0],plate)
  let tip=0
  for(let i=1;i<position.count;i++)if(position.getY(i)>position.getY(tip))tip=i
  for(const k of [0,tip*3])assert.deepEqual(color.array.slice(k,k+3),original.slice(k,k+3))
  assert.deepEqual(other.geometry.attributes.color.array,right)
  let shaded=0,neutral=0,warm=0
  for(let k=0;k<original.length;k+=3){
    if(color.array[k]===original[k])continue
    const r=color.array[k]/original[k],g=color.array[k+1]/original[k+1]
    assert.ok(g<=r+1e-6&&r<1)
    assert.ok(r/g<=1.071)
    if(r-g>1e-6)warm++
    else neutral++
    shaded++
  }
  assert.ok(warm>0&&neutral>0&&shaded<position.count)
  sync(look)
  assert.deepEqual(color.array,original)
  m.digits.toePlateFold=-100
  const flat=sync(look)[0].geometry.attributes.color.array.slice()
  assert.deepEqual(sync(recess)[0].geometry.attributes.color.array,flat)
  disposeToePlates(mesh)
})

test('the fitted shadow follows the selected nail, clears on removal and preserves other visibility',()=>{
  const {sync,m,mesh}=fixture()
  const n=m.positions.length/3
  const shade=new T.BufferAttribute(new Float32Array(n*4),4)
  for(let i=0;i<n;i++)shade.setXYZW(i,.25,.75,.5,0)
  const base=shade.array.slice()
  mesh.geometry.setAttribute('shade',shade)
  const look={footDetail:{left:{nailOcclusion:90}}}
  const [plate,,,,,other]=sync(look)
  const {nailContact:mask,position}=plate.geometry.attributes
  const stamp=shade.array.slice()
  assert.ok(stamp.some((v,i)=>i%4===3&&v>0))
  assert.ok(stamp.every((v,i)=>i%4!==3||v>=0&&v<=.9))
  assert.ok(stamp.every((v,i)=>i%4===3&&i<2*n||v===base[i]))
  assert.ok(mask.array.some(v=>v>0))
  assert.ok(!other.geometry.attributes.nailContact.array.some(Boolean))
  let tip=0
  for(let i=1;i<position.count;i++)if(position.getY(i)>position.getY(tip))tip=i
  assert.equal(mask.getX(0),0)
  assert.equal(mask.getX(tip),0)
  const version=shade.version
  sync({...look,skin:'#c88162'})
  assert.equal(shade.version,version)
  sync({})
  assert.deepEqual(shade.array,base)
  assert.ok(!mask.array.some(Boolean))
  sync(look)
  assert.deepEqual(shade.array,stamp)
  m.digits.toePlateFold=-100
  sync(look)
  assert.deepEqual(shade.array,base)
  m.digits.toePlateFold=0
  sync(look)
  assert.deepEqual(shade.array,stamp)
  disposeToePlates(mesh)
  assert.deepEqual(shade.array,base)
})

test('light lost in the recess also attenuates clearcoat on the nail',()=>{
  const {sync,mesh}=fixture()
  const [plate]=sync({footDetail:{left:{nailOcclusion:70}}})
  for(const material of plate.material){
    const shader={...T.ShaderLib[material.isMeshPhysicalMaterial?'physical':'standard']}
    material.onBeforeCompile(shader)
    assert.match(shader.vertexShader,/vNailContact=nailContact/)
    const shadow=shader.fragmentShader.indexOf('outgoingLight*=exp(-vNailContact)')
    assert.ok(shadow>shader.fragmentShader.indexOf('clearcoatSpecularIndirect'))
    assert.ok(shadow<shader.fragmentShader.indexOf('#include <opaque_fragment>'))
  }
  disposeToePlates(mesh)
})

test('edge transmission and warmth leave the bed, plate shape and opaque polish alone',()=>{
  const {sync,m,mesh}=fixture()
  const look={skin:'#b68368',nailTint:12}
  const read=digits=>{
    m.digits.left={indextoeNailEdge:-.6,...digits}
    const [,plate,,,,,other]=sync(look)
    const {position,color}=plate.geometry.attributes
    let tip=0
    for(let i=1;i<position.count;i++)if(position.getY(i)>position.getY(tip))tip=i
    return {bed:color.array.slice(0,3),edge:color.array.slice(tip*3,tip*3+3),
      shape:position.array,opposite:other.geometry.attributes.color.array}
  }
  const initial=read({}),clear=read({toePlateTranslucency:100}),warm=read({toePlateIvory:100})
  for(const next of [clear,warm]){
    assert.deepEqual(next.bed,initial.bed)
    assert.deepEqual(next.shape,initial.shape)
    assert.deepEqual(next.opposite,initial.opposite)
  }
  assert.ok(clear.edge[1]<initial.edge[1])
  assert.ok(warm.edge[2]/initial.edge[2]<warm.edge[0]/initial.edge[0])
  look.nailTint=100
  assert.deepEqual(read({toePlateTranslucency:96,toePlateIvory:84}).edge,read({}).edge)
  disposeToePlates(mesh)
})

test('soft highlights broaden both lobes only on the chosen foot and respond to polish edits',()=>{
  const {sync,m,mesh}=fixture()
  const look={nailTint:22}
  const originalBed=sync(look)[0].geometry.attributes.color.array.slice()
  m.digits.left={toePlateSatin:85}
  const [left,,,,,right]=sync(look)
  const satin=left.material[0],original=right.material[0]
  assert.ok(satin.roughness>original.roughness)
  assert.ok(satin.clearcoatRoughness>original.clearcoatRoughness)
  assert.deepEqual(left.geometry.attributes.color.array,originalBed)
  const shine=satin.clearcoat
  sync({nailTint:70})
  assert.ok(satin.clearcoat>shine)
  sync(look)
  assert.equal(satin.clearcoat,shine)
  disposeToePlates(mesh)
})

test('fold transmission is local to the selected foot, clears on removal, and only absorbs light',()=>{
  const {sync,m,mesh}=fixture()
  const shade=new T.BufferAttribute(new Float32Array(m.positions.length/3*4),4)
  mesh.geometry.setAttribute('shade',shade)
  const light=nailTransmission(shade)
  const look={footDetail:{left:{nailOcclusion:62},right:{nailOcclusion:62}}}
  m.digits.left={toePlateContact:90}
  const [plate,,,,,other]=sync(look)
  assert.deepEqual(light.toArray(),[.9,0])
  const field=plate.geometry.attributes.nailContact
  assert.equal(field.itemSize,3)
  let warm=0
  for(let i=0;i<field.count;i++){
    const r=field.getX(i),g=field.getY(i),b=field.getZ(i)
    assert.ok(r>=0&&g>=r&&b>=g&&Number.isFinite(b))
    if(g>r)warm++
  }
  assert.ok(warm>0)
  const neutral=other.geometry.attributes.nailContact
  for(let i=0;i<neutral.count;i++)assert.equal(neutral.getX(i),neutral.getZ(i))
  sync({})
  assert.deepEqual(light.toArray(),[0,0])
  assert.ok(!field.array.some(Boolean))
  sync(look)
  assert.deepEqual(light.toArray(),[.9,0])
  disposeToePlates(mesh)
  assert.deepEqual(light.toArray(),[0,0])
  assert.ok(!shade.array.some(Boolean))
})

test('changing one toe recolors its natural nail and fold while keeping opaque polish unchanged',()=>{
  const {sync,mesh}=fixture()
  const base={skin:'#aa8977',nailTint:0}
  const palette=look=>sync(look).map(p=>p.geometry.attributes.color.array.slice())
  const a=palette(base)
  const detail={left:{indextoeLightness:30}}
  const b=palette({...base,footDetail:detail})
  for(let i=0;i<10;i++){
    if(i===1)assert.ok(b[i][0]>a[i][0]&&b[i].at(-1)>a[i].at(-1))
    else assert.deepEqual(b[i],a[i])
  }
  detail.left.indextoeWarmth=23
  const c=palette({...base,footDetail:detail})
  assert.ok(c[1][1]<b[1][1]&&c[1].at(-1)<b[1].at(-1))
  const polish={...base,nailTint:100,nailColor:'#5c77aa'}
  const tinted=palette({...polish,footDetail:detail})
  const bare=palette(polish)
  assert.deepEqual(tinted[1].slice(0,3),bare[1].slice(0,3))
  disposeToePlates(mesh)
})

test('the translucent edge can tilt independently of the plate and skin',()=>{
  const {sync,m,mesh}=fixture()
  const read=(width,tilt,nailTint=0)=>{
    m.digits.left={indextoeNailBand:width,indextoeNailBandTilt:tilt,indextoeNailEdge:.24}
    const [,plate,,,,,other]=sync({skin:'#b68368',nailTint})
    const {position,normal,color}=plate.geometry.attributes
    return {p:position.array.slice(),n:normal.array.slice(),c:color.array.slice(),other:other.geometry.attributes.color.array.slice()}
  }
  const base=read(0,0),a=read(.4,20),b=read(.4,-20),wide=read(1,0)
  for(const other of [a,b,wide]){
    assert.deepEqual(other.p,base.p)
    assert.deepEqual(other.n,base.n)
    assert.deepEqual(other.other,base.other)
    assert.deepEqual(other.c.slice(0,3),base.c.slice(0,3))
    assert.notDeepEqual(other.c,base.c)
  }
  assert.ok(a.c.some((v,i)=>v>b.c[i]+.005))
  assert.ok(a.c.some((v,i)=>v<b.c[i]-.005))
  assert.deepEqual(read(.7,12,100).c,read(0,0,100).c)
  assert.deepEqual(read(0,0),base)
  disposeToePlates(mesh)
})

test('fitted perfusion updates a live nail bed on one side and keeps opaque polish intact',()=>{
  const {sync,mesh}=fixture()
  const look={skin:'#e2c1b5',nailTint:0,footDetail:{left:{studySkin:0}}}
  const [plate,,,,,other]=sync(look)
  const color=plate.geometry.attributes.color
  const base=color.array.slice(),opposite=other.geometry.attributes.color.array.slice()
  look.footDetail.left.studySkin=100
  assert.equal(sync(look)[0],plate)
  assert.ok(color.getX(0)>base[0]&&color.getZ(0)<base[2])
  assert.deepEqual(other.geometry.attributes.color.array,opposite)
  look.nailTint=100
  sync(look)
  const polish=color.array.slice(0,3)
  look.footDetail.left.studySkin=0
  sync(look)
  assert.deepEqual(color.array.slice(0,3),polish)
  look.nailTint=0
  sync(look)
  assert.deepEqual(color.array,base)
  disposeToePlates(mesh)
})
