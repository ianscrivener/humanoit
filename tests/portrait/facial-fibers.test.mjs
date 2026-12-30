import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Group,Vector3,Matrix4,Scene,Mesh,MeshStandardMaterial,OrthographicCamera,ShaderLib} from 'three'
import {fiberShadows} from '../../src/portrait/fiber-shadow.js'
import {groomStrokes} from '../../src/portrait/face-groom.js'
import {suspendFiberInspection} from '../../src/portrait/fiber-contact.js'
import {fiberState} from '../../src/portrait/fiber-light.js'
import {topology} from '../../src/math/mesh.js'
import {createBeard} from '../../src/portrait/beard.js'
import {groomVisibility} from '../../src/portrait/fiber-visibility.js'
import {pigmentation} from '../../src/portrait/pigment.js'

// Synthetic cheek pair, upper lip, chin, vermilion and a degenerate face.
// The two cheek triangles have equal area and unequal UV footprints.
function fixture(center=false){
  const anchor=new Float32Array(24049*3),triangles=[]
  function patch(x,y,z,w=14,h=12){
    const i=triangles.length
    anchor.set([x,y,z,x+w,y,z,x,y+h,z].map(n=>n*.001),3*i)
    triangles.push(i,i+1,i+2)
  }
  patch(41,1524,96)
  patch(-55,1524,96)
  if(center)patch(-4,1555,128,8,6)
  patch(2,1546,110,15,8)
  patch(-4,1507,110,8,16)
  patch(-4,1531,114,8,9)
  patch(35,1517,103,0,0)
  for(const [a,b,y] of [[12104,21062,1.542],[2878,6130,1.53]]){
    anchor.set([0,y,.11],a*3)
    anchor.set([.028,y,.11],b*3)
  }
  const uv=[0,0,1,0,0,1,0,0,.025,0,0,.042]
  const face=new Group(),follower=new Matrix4()
  const update=createBeard({anchor,triangles,uv},face,follower)
  const positions=anchor.slice()
  const layer=name=>face.children.find(m=>m.userData.fiberLayer===name)
  const settings={faceFidelity:true,beardDensity:100,beardCheeks:100,fuzzDensity:60}
  function draw(overrides={}){
    update({anchor},{...settings,...overrides},positions)
    return layer('beard')?.userData.faceFibers
  }
  return {anchor,positions,face,follower,draw,layer}
}

function xyz(data,i){return new Vector3().fromArray(data,i*3)}
function ids(arr){return arr.map(r=>r.id)}
function length(data,i){
  const first=i*(data.segments+1)
  let sum=0
  for(let j=first;j<first+data.segments;j++)sum+=xyz(data.points,j).distanceTo(xyz(data.points,j+1))
  return sum
}

test('area sampling, exclusions, stable thinning and independent regions',()=>{
  const {draw,layer}=fixture()
  const dense=draw(),mustache=layer('mustache').userData.faceFibers
  const fuzz=layer('fuzz').userData.faceFibers
  const a=dense.roots.filter(r=>r.j===0).length,b=dense.roots.filter(r=>r.j===9).length
  assert.ok(a>50&&Math.abs(a-b)<.25*(a+b))
  assert.ok(mustache.roots.length>10&&fuzz.roots.length>10)
  assert.ok(mustache.roots.every(r=>r.j===18))
  for(const {roots} of [dense,mustache,fuzz])assert.ok(roots.every(r=>r.j<36))
  const sparse=draw({beardDensity:25,beardMustacheDensity:85})
  assert.ok(sparse.roots.length>0&&sparse.roots.length<dense.roots.length)
  const orig=new Set(ids(dense.roots))
  assert.ok(sparse.roots.every(r=>orig.has(r.id)))
  draw({beardDensity:0,beardMustacheDensity:85})
  assert.equal(layer('beard').visible,false)
  assert.deepEqual(layer('mustache').userData.faceFibers,mustache)
  assert.deepEqual(layer('fuzz').userData.faceFibers,fuzz)
  assert.deepEqual(draw(),dense)
  assert.deepEqual(fixture().draw(),dense)
})

test('curve length, blunt cut, taper, and pigment are independent on both the mesh and the centerline',()=>{
  const {draw,layer}=fixture()
  const settings={beardVariation:0,beardLengthMm:1.1,beardDiameterMm:.08}
  const base=draw(settings)
  const ribbon=layer('beard')
  assert.ok(base.segments>=2)
  assert.ok(Math.abs(length(base,0)-.0011)<1e-6)
  assert.ok(base.widths.every(w=>Math.abs(w-.00008)<1e-9))
  assert.equal(ribbon.geometry.index.count,6*base.segments*base.roots.length)
  const {fiberTangent,position}=ribbon.geometry.attributes
  assert.ok(fiberTangent.array.every(Number.isFinite))
  const end=base.segments*2
  assert.ok(Math.abs(xyz(position.array,end).distanceTo(xyz(position.array,end+1))-.00008)<1e-7)
  const wider=draw({...settings,beardDiameterMm:.13})
  assert.deepEqual(wider.points,base.points)
  assert.ok(wider.widths[0]>base.widths[0])
  const tapered=draw({...settings,beardTaper:100})
  assert.deepEqual(tapered.points,base.points)
  assert.equal(tapered.widths[0],base.widths[0])
  assert.equal(tapered.widths[tapered.segments],0)
  const long=draw({...settings,beardLengthMm:30})
  assert.ok(long.segments>base.segments&&Math.abs(length(long,0)-.03)<1e-6)
  assert.equal(long.widths[long.segments],base.widths[0])
  const before=long.colors.slice(),points=long.points.slice()
  const dyed=draw({...settings,beardLengthMm:30,beardGray:100})
  assert.notDeepEqual(dyed.colors,before)
  assert.deepEqual(dyed.points,points)
})

test('rigid motion, local stretch and reuse of position buffers keep the same exact roots',()=>{
  const {draw,anchor,follower,positions,layer}=fixture()
  const hair=draw(),before=hair.points.slice(),buffer=layer('beard').geometry.attributes.position
  const version=buffer.version
  draw()
  assert.equal(buffer.version,version)
  follower.makeRotationY(.64).setPosition(.05,.13,-.03)
  for(let j=0;j<45;j+=3){
    const p=new Vector3().fromArray(anchor,j)
    if(j===3)p.z+=.009
    p.applyMatrix4(follower).toArray(positions,j)
  }
  assert.equal(draw(),hair)
  assert.notDeepEqual(hair.points,before)
  for(const [i,{j,k,l,u,v}] of hair.roots.entries()){
    const expected=new Vector3().fromArray(positions,j).multiplyScalar(1-u-v)
      .addScaledVector(new Vector3().fromArray(positions,k),u)
      .addScaledVector(new Vector3().fromArray(positions,l),v)
    const p=xyz(hair.points,i*(hair.segments+1)).applyMatrix4(follower)
    assert.ok(p.distanceTo(expected)<2e-7)
  }
  positions.fill(0,0,9)
  assert.ok(draw().points.every(Number.isFinite))
  positions.set(anchor)
  follower.identity()
  assert.deepEqual(draw().points,before)
})

test('zero trim keeps shaved roots with contact marks, while disabled density and legacy mode clear them',()=>{
  const {draw,face,layer}=fixture()
  const idsBefore=ids(draw().roots)
  const shaved=draw({beardLengthMm:0})
  const marks=face.getObjectByName('Beard follicles')
  assert.deepEqual(ids(shaved.shavedRoots),idsBefore)
  assert.equal(shaved.shavedColors.length,3*idsBefore.length)
  assert.equal(shaved.points.length,0)
  assert.equal(layer('beard').geometry.drawRange.count,0)
  assert.ok(marks.visible&&marks.userData.portraitPreview)
  assert.equal(marks.material.premultipliedAlpha,true)
  draw({beardLengthMm:0,beardRootShadow:0,beardStubbleShade:0})
  assert.equal(marks.visible,false)
  draw({beardLengthMm:0,beardRootShadow:0,beardStubbleShade:0,fiberDebug:'roots'})
  assert.equal(marks.visible,true)
  assert.equal(marks.geometry.drawRange.count,6*idsBefore.length)
  const bare=draw({beardDensity:0})
  assert.equal(bare.shavedRoots.length,0)
  assert.equal(marks.visible,false)
  draw({faceFidelity:false})
  assert.equal(layer('beard'),undefined)
  assert.equal(layer('fuzz'),undefined)
  assert.equal(face.getObjectByName('Facial hair').visible,true)
  draw()
  assert.equal(face.getObjectByName('Facial hair').visible,false)
})

test('a density stroke can erase one cheek, a guide selects one follicle, and trimming retains it',()=>{
  const {draw}=fixture(),base=draw()
  const stroke={region:'beard',radius:25,strength:1,points:[[.046,1.528,.096]]}
  const erased=draw({faceGroom:[{...stroke,tool:'density',value:0}]})
  assert.ok(erased.roots.length<base.roots.length)
  assert.ok(erased.roots.every(r=>r.j!==0))
  assert.deepEqual(ids(erased.roots.filter(r=>r.j===9)),ids(base.roots.filter(r=>r.j===9)))
  const guide={...stroke,tool:'guide',points:[...stroke.points,[.051,1.528,.096]]}
  assert.equal(draw({beardDensity:0,faceGroom:[guide]}).roots.length,0)
  const single=draw({beardDensity:.00001,faceGroom:[guide]})
  assert.equal(single.roots.length,1)
  assert.equal(single.roots[0].guide,true)
  assert.ok(Math.abs(length(single,0)-.005)<1e-6)
  const trim=draw({beardDensity:.00001,faceGroom:[guide,{...stroke,tool:'length',value:0}]})
  assert.deepEqual(ids(trim.shavedRoots),ids(single.roots))
})

test('the old frame-driven jaw tint is removed only in fidelity mode',()=>{
  const {anchor}=fixture(),pigment=pigmentation(anchor)
  pigment.update(1,'none')
  const original=pigment.tint.slice()
  pigment.update(1,'none',68,1,true)
  const chin=pigment.tint[27]
  assert.ok(chin>original[27])
  pigment.update(0,'none',68,1,true)
  assert.ok(Math.abs(pigment.tint[27]-chin)<1e-6)
  pigment.update(1,'none')
  assert.deepEqual(pigment.tint,original)
})

test('under-jaw roots wrap onto downward facing skin and feather out before the lower throat',()=>{
  const {anchor}=fixture()
  anchor.set([-.012,1.49,.065,.012,1.49,.065,-.012,1.49,.095,
    -.012,1.464,.055,.012,1.464,.055,-.012,1.464,.085])
  const face=new Group(),draw=createBeard({anchor,triangles:[0,1,2,3,4,5]},face)
  const look={faceFidelity:true,beardDensity:90,beardLengthMm:1,beardStubbleShade:0}
  draw({anchor},look)
  const mesh=face.getObjectByName('Beard'),dots=face.getObjectByName('Beard follicles')
  const {roots,points,segments}=mesh.userData.faceFibers
  assert.ok(roots.length>20&&roots.every(r=>r.j===0))
  for(let i=0;i<roots.length;i++){
    const j=i*(segments+1)
    assert.ok(Math.abs(points[3*j+1]-1.49)<1e-7)
    assert.ok(points[3*(j+1)+1]<points[3*j+1])
  }
  const before=points.slice()
  assert.equal(dots.material.uniforms.stubbleShade.value,0)
  draw({anchor},{...look,beardStubbleShade:80})
  assert.equal(dots.material.uniforms.stubbleShade.value,.8)
  assert.deepEqual(points,before)
})

test('curved guides steer a single strand along the stroke and retain their authored length',()=>{
  const {draw}=fixture()
  const stroke={region:'beard',tool:'guide',radius:5,strength:1,
    points:[[.045,1.525,.096],[.049,1.525,.096],[.049,1.529,.096]]}
  const data=draw({faceGroom:[stroke]})
  const i=data.roots.findIndex(r=>r.guide)
  assert.ok(i>=0)
  assert.equal(data.roots.filter(r=>r.guide).length,1)
  const first=i*(data.segments+1),last=first+data.segments
  const start=xyz(data.points,first+1).sub(xyz(data.points,first))
  const end=xyz(data.points,last).sub(xyz(data.points,last-1))
  assert.ok(start.x>.001&&Math.abs(start.y)<1e-6)
  assert.ok(end.y>.001&&Math.abs(end.x)<1e-6)
  assert.ok(Math.abs(length(data,i)-.008)<1e-6)
  const shaved=draw({faceGroom:[stroke],beardLengthMm:0})
  assert.equal(shaved.roots.length,0)
  assert.ok(shaved.shavedRoots.some(r=>r.id===data.roots[i].id))
})

test('a masked photo half leaves the other side intact and a subsequent brush can restore density',()=>{
  const {draw}=fixture(),base=draw()
  const right=new Array(13*13*3).fill(0)
  const faceGroomPhoto={beard:[null,right]}
  const trimmed=draw({faceGroomPhoto})
  assert.equal(trimmed.roots.filter(r=>r.j===0).length,0)
  assert.deepEqual(trimmed.roots.filter(r=>r.j===9),base.roots.filter(r=>r.j===9))
  const restore={tool:'density',region:'beard',radius:25,strength:1,value:1,points:[[.046,1.528,.096]]}
  const filled=draw({faceGroomPhoto,faceGroom:[restore]})
  assert.ok(filled.roots.some(r=>r.j===0))
})

test('temporary follicle inspection can isolate marks without changing the exported roots',()=>{
  const {draw,face}=fixture()
  const hair=draw(),marks=face.getObjectByName('Beard follicles')
  assert.equal(marks.visible,true)
  assert.equal(draw({[groomVisibility]:{beard:false}}),hair)
  assert.equal(marks.visible,false)
  assert.equal(draw({[groomVisibility]:{beard:false,folliclesOnly:true}}),hair)
  assert.equal(marks.visible,true)
  draw({[groomVisibility]:{follicles:false}})
  assert.equal(marks.visible,false)
  draw()
  assert.equal(marks.visible,true)
})

test('studio output hides diagnostic ribbons and follicle markers and restores both views',()=>{
  const first=fixture(),second=fixture()
  const figures=[first,second].map(({face})=>({portrait:{face}}))
  const dots=first.face
  for(const [i,debug] of ['roots','direction','density'].entries()){
    first.draw({fiberDebug:debug,beardLengthMm:0})
    second.draw({fiberDebug:debug})
    const cut=dots.getObjectByName('Beard follicles'),grown=second.face.getObjectByName('Beard follicles')
    const mode=fiberState(second.layer('beard')).fiberDebug
    const initial=cut.material.blending
    assert.equal(mode.value,i+1)
    assert.equal(cut.material.uniforms.inspect.value,i===0)
    assert.equal(grown.visible,false)
    const restore=suspendFiberInspection(...figures)
    assert.equal(mode.value,0)
    assert.equal(cut.visible,true)
    assert.equal(cut.material.uniforms.inspect.value,false)
    assert.equal(grown.visible,true)
    assert.equal(grown.geometry.drawRange.start,0)
    restore()
    assert.equal(mode.value,i+1)
    assert.equal(cut.visible,i===0)
    assert.equal(cut.material.uniforms.inspect.value,i===0)
    assert.equal(cut.material.blending,initial)
    assert.equal(grown.visible,false)
  }
})

test('a rising adjacent patch lifts longer hairs without changing their anchors or arc length',()=>{
  const anchor=new Float32Array([.041,1.524,.096,.053,1.524,.096,.041,1.537,.096,.047,1.52,.096])
  const triangles=[0,1,2,1,0,3],face=new Group()
  const update=createBeard({anchor,triangles,topology:topology(4,triangles)},face)
  const look={faceFidelity:true,beardDensity:100,beardLengthMm:8,fuzzDensity:0}
  const positions=anchor.slice()
  update({anchor},look,positions)
  const hairs=face.getObjectByName('Beard').userData.faceFibers
  const i=hairs.roots.findIndex(r=>r.j===0),first=i*(hairs.segments+1),last=first+hairs.segments
  assert.ok(i>=0)
  const initial=hairs.points.slice(),arc=length(hairs,i)
  positions[11]+=.005
  update({anchor},look,positions)
  assert.deepEqual(xyz(hairs.points,first),xyz(initial,first))
  assert.ok(xyz(hairs.points,last).z>xyz(initial,last).z+.0005)
  assert.ok(Math.abs(arc-length(hairs,i))<1e-6)
  update({anchor},look,anchor)
  assert.deepEqual(hairs.points,initial)
})

test('sideburns descend and long beard tips continue past the jaw without reversing',()=>{
  const {anchor}=fixture()
  anchor.set([.061,1.561,.055,.067,1.561,.055,.061,1.578,.055,
    -.006,1.49,.077,.006,1.49,.077,-.006,1.49,.099])
  const face=new Group(),update=createBeard({anchor,triangles:[0,1,2,3,4,5]},face)
  update({anchor},{faceFidelity:true,beardDensity:100,beardLengthMm:13,fuzzDensity:0})
  const {segments,points,roots}=face.getObjectByName('Beard').userData.faceFibers
  assert.ok(roots.some(r=>r.j===0)&&roots.some(r=>r.j===9))
  for(let i=0;i<roots.length;i++){
    const j=i*(segments+1)
    assert.ok(xyz(points,j+segments).y<xyz(points,j).y)
  }
})

test('soft erasure removes the same beard and mustache roots from contact tint and occlusion',()=>{
  const {face,draw,layer}=fixture()
  const body=new Mesh(undefined,new MeshStandardMaterial()),scene=new Scene()
  scene.add(body,face)
  fiberShadows(body,{face,group:face})
  const renderer={info:{render:{frame:0}},getCurrentViewport:v=>v.set(0,0,1024,1024)}
  const camera=new OrthographicCamera(-.08,.08,.08,-.08)
  const shader={...ShaderLib.standard,uniforms:{}}
  body.material.onBeforeCompile(shader)
  function shadow(){
    scene.updateMatrixWorld()
    renderer.info.render.frame++
    body.onBeforeRender(renderer,scene,camera,body.geometry,body.material)
    return shader.uniforms.fiberField.value.image.data.slice()
  }
  const energy=a=>a.reduce((sum,x)=>sum+x,0)
  for(const [region,point] of [['beard',[.046,1.528,.096]],['mustache',[.006,1.549,.11]]]){
    draw()
    const other=region==='beard'?'mustache':'beard'
    const dots=face.getObjectByName(region==='beard'?'Beard follicles':'Mustache follicles')
    const active=()=>layer(region).userData.faceFibers.roots
    const edit={region,radius:8,strength:100,softness:55,tool:'erase'}
    const erased=groomStrokes([[point]],edit)
    const roots=ids(active()),before=shadow(),neighbor=layer(other).userData.faceFibers
    draw({faceGroom:erased})
    assert.ok(active().length<roots.length)
    assert.equal(dots.geometry.drawRange.count,active().length*6)
    assert.equal(layer(other).userData.faceFibers,neighbor)
    assert.ok(energy(shadow())<energy(before))
    draw({faceGroom:[...erased,...groomStrokes([[point]],{...edit,tool:'restore',softness:0})]})
    assert.deepEqual(ids(active()),roots)
    assert.equal(dots.geometry.drawRange.count,roots.length*6)
    assert.deepEqual(shadow(),before)
  }
})

test('cached paths survive removal, regrowth and changes in segment count exactly',()=>{
  const {draw,layer}=fixture()
  const p=[.046,1.528,.096],brush={region:'beard',radius:5,strength:100,softness:0}
  const erase=groomStrokes([[p]],{...brush,tool:'erase'})
  const length=groomStrokes([[p]],{...brush,tool:'length',length:200})
  const comb=groomStrokes([[p,[.041,1.527,.096]]],{...brush,tool:'comb'})
  const grow=groomStrokes([[p]],{...brush,tool:'restore'})
  for(const faceGroom of [[],erase,[...erase,...grow],comb,[...comb,...length],length,[],erase,[]]){
    const settings={faceGroom,beardLengthMm:4,beardVariation:0}
    const reference=fixture()
    assert.deepEqual(draw(settings),reference.draw(settings))
    for(const key of ['position','normal','color','fiberOffset','fiberTangent']){
      assert.deepEqual(layer('beard').geometry.attributes[key].array,
        reference.layer('beard').geometry.attributes[key].array)
    }
  }
})

test('clump draws cheek tips together while preserving every anchor and physical length',()=>{
  const {draw}=fixture()
  const settings={beardLengthMm:3,beardVariation:0,beardCurl:0}
  const before=draw(settings),points=before.points.slice()
  const path=[[.046,1.536,.096],[.046,1.524,.096]]
  const faceGroom=groomStrokes([path],{tool:'clump',region:'beard',radius:6,clump:100,strength:100,softness:0})
  const after=draw({...settings,faceGroom})
  assert.deepEqual(ids(after.roots),ids(before.roots))
  let original=0,gathered=0
  after.roots.forEach((root,i)=>{
    const start=i*(after.segments+1),tip=start+after.segments
    assert.deepEqual(xyz(after.points,start),xyz(points,start))
    assert.ok(Math.abs(length(after,i)-.003)<.000001)
    if(root.j!==0)return assert.deepEqual(xyz(after.points,tip),xyz(points,tip))
    original+=Math.abs(xyz(points,tip).x-.046)
    gathered+=Math.abs(xyz(after.points,tip).x-.046)
  })
  assert.ok(gathered<original*.65)
  const release={...faceGroom[0],value:0}
  assert.deepEqual(draw({...settings,faceGroom:[...faceGroom,release]}).points,points)
})

test('local dye reaches both ribbon edges, shaved stubble and the contact tint without moving follicles',()=>{
  const {draw,face,layer}=fixture(),settings={beardLengthMm:3}
  const before=draw(settings),points=before.points.slice(),colors=before.colors.slice()
  const faceGroom=groomStrokes([[[.046,1.53,.096]]],{tool:'dye',region:'beard',dyeColor:'#ff0000',tipColor:'#0000ff',
    radius:12,strength:100,softness:0})
  const dyed=draw({...settings,faceGroom})
  assert.deepEqual(dyed.points,points)
  const color=layer('beard').geometry.attributes.color
  const contact=face.getObjectByName('Beard follicles').geometry.attributes.attenuation
  const vertex=i=>[color.getX(i),color.getY(i),color.getZ(i)]
  const stride=dyed.verticesPerStrand
  const i=dyed.roots.findIndex(r=>r.j===0)
  assert.ok(i>=0)
  assert.deepEqual(xyz(dyed.colors,i).toArray(),[1,0,0])
  assert.equal(contact.getX(4*i),0)
  assert.ok(contact.getY(4*i)>0)
  for(const side of [0,1]){
    assert.deepEqual(vertex(i*stride+side),[1,0,0])
    assert.deepEqual(vertex((i+1)*stride-2+side),[0,0,1])
  }
  const other=dyed.roots.findIndex(r=>r.j===9)
  assert.deepEqual(xyz(dyed.colors,other),xyz(colors,other))
  faceGroom[0].dyeColor='#00ff00'
  const green=draw({...settings,faceGroom})
  assert.deepEqual(xyz(green.colors,i).toArray(),[0,1,0])
  const shaved=draw({beardLengthMm:0,faceGroom})
  assert.deepEqual(xyz(shaved.shavedColors,i).toArray(),[0,1,0])
})

test('residual stubble and follicle marks toggle independently without rebuilding the cut',()=>{
  const {draw,face}=fixture()
  for(const beardLengthMm of [1.2,0]){
    const hair=draw({beardLengthMm})
    const set=visibility=>draw({beardLengthMm,[groomVisibility]:visibility})
    const marks=['Beard','Mustache'].map(prefix=>face.getObjectByName(prefix+' follicles'))
    const fuzz=face.getObjectByName('Peach fuzz follicles')
    function check(roots,stubble){
      for(const mark of marks){
        const u=mark.material.uniforms
        assert.equal(mark.visible,roots||stubble)
        assert.equal(u.rootStrength.value,roots?.4:0)
        assert.equal(u.stubbleShade.value,stubble?.45:0)
      }
    }
    check(true,true)
    assert.equal(set({follicles:false,stubble:true}),hair)
    check(false,true)
    assert.equal(fuzz.visible,false)
    set({stubble:false})
    check(true,false)
    assert.equal(set({beard:false,mustache:false,stubble:true,follicles:false,stubbleOnly:true}),hair)
    check(false,true)
    set({beard:false,mustache:false,stubble:false,follicles:false})
    check(false,false)
    set(undefined)
    check(true,true)
  }
})

test('a glazed patch stays on the same follicles through thinning and facial movement',()=>{
  const {draw,positions,layer}=fixture()
  const faceGroom=groomStrokes([[[.046,1.53,.096]]],{tool:'dye',region:'beard',dyeColor:'#9e704e',tipColor:'#f2e4cd',
    radius:5,strength:72,softness:90})
  const settings={beardLengthMm:2,beardVariation:0,faceGroom}
  const dense=draw(settings)
  const rgba=layer('beard').geometry.attributes.color.array
  const width=dense.verticesPerStrand*4
  const pigments=new Map(dense.roots.map(({id},i)=>[id,rgba.slice(width*i,width*(i+1))]))
  // Move the whole cheek beyond the original brush footprint.
  for(let i=0;i<9;i+=3)positions[i]+=.012
  const sparse=draw({...settings,beardDensity:43})
  assert.ok(sparse.roots.length<dense.roots.length)
  assert.ok(sparse.roots.some(root=>root.j===0))
  const moved=layer('beard').geometry.attributes.color.array
  sparse.roots.forEach(({id},i)=>assert.deepEqual(moved.subarray(width*i,width*(i+1)),pigments.get(id)))
})

test('center fill opens only the upper lip gap and restores the same default follicles',()=>{
  const {draw,layer}=fixture(true)
  const roots=()=>layer('mustache').userData.faceFibers.roots
  const beard=ids(draw().roots),original=ids(roots())
  assert.deepEqual(ids(draw({mustacheCenterFill:100}).roots),beard)
  const extra=roots().filter(r=>!original.includes(r.id))
  assert.ok(extra.length>10)
  for(const r of extra){
    assert.equal(r.j,18)
    assert.ok(1.555+.006*r.v<1.5602)
  }
  draw({mustacheCenterFill:0})
  assert.deepEqual(ids(roots()),original)
  draw({mustacheCenterFill:100,beardMustacheDensity:0})
  assert.equal(layer('mustache').visible,false)
})

test('per-root mustache calibration keeps center fill editable across saves',async()=>{
  const {readFidelity}=await import('../../src/portrait/fidelity-file.js')
  const {draw,layer}=fixture(true)
  const roots=()=>layer('mustache').userData.faceFibers.roots
  draw({mustacheCenterFill:100})
  const rows=roots().map(r=>r.id).sort((a,b)=>a-b).map(id=>{
    const row=Buffer.alloc(7)
    row.writeUInt32LE(id)
    row.writeUInt16LE(65535,4)
    return row
  })
  const data=Buffer.concat(rows).toString('base64').match(/.{1,2048}/g)
  const mustache=[Array(165).fill(0),Array(165).fill(0)]
  const fit=readFidelity({faceFidelity:true,mustacheCenterFill:100,faceGroomPhoto:{mustache,mustacheSites:{version:1,data}}})
  draw(fit)
  const full=ids(roots())
  const saved=readFidelity({...fit,mustacheCenterFill:0})
  draw(saved)
  assert.ok(roots().length<full.length)
  draw({...saved,mustacheCenterFill:100})
  assert.deepEqual(ids(roots()),full)
})
