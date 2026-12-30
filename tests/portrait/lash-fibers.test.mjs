import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {joinRig} from '../../src/rig/combined.js'
import {LIDS,HEAD,LASH,JOINTS} from '../../src/head/archive.js'
import {follower} from '../../src/portrait/surface.js'
import {lashFibres} from '../../src/portrait/articulation.js'
import {lids,lidRims} from '../../src/portrait/cornea.js'
import {lashCards} from '../../src/portrait/head-material.js'
import {movingLids,fitLashCards,lashBinding} from '../../src/portrait/lash-attachment.js'
import {fiberState} from '../../src/portrait/fiber-light.js'
import {lashSettings} from '../../src/portrait/head-properties.js'
import {facialHairExport,bindLashCards,portableLashCards} from '../../src/studio/fiber-export.js'
import {lashNormals,lashSurface,sampleLashCells} from '../../src/character/lash-surface.js'

// Four synthetic parabolic rims and intentionally detached strip guides.
function fixture(){
  const anchor=new Float32Array(3*(Math.max(...lids.flat(2),...lidRims.flat())+1)),triangles=[]
  const lashBase=[],stripCounts=[],stripTop=[],strips=[],uv=[]
  for(const [s,pair] of lids.entries())for(const [r,row] of pair.entries()){
    const side=s?1:-1,top=r===0
    for(const [i,id] of row.entries()){
      const t=i/(row.length-1),arc=4*t*(1-t)
      anchor.set([side*(.016+t*.032),1.605+(top?.008:-.003)*arc,.099+.008*arc],3*id)
      if(i)triangles.push(row[i-1],id,0)
    }
    for(let n=0;n<12;n++){
      stripCounts.push(3)
      stripTop.push(+top)
      for(let i=0;i<3;i++)for(let edge=0;edge<2;edge++){
        const x=side*(.019+.002*n+.00096*edge)
        strips.push(lashBase.length/3)
        lashBase.push(x+.00025*i*side,1.601+i*(top?.001:-.00055),.096+i*(top?.003:.0017))
        uv.push(.1+edge*.02,.5-i*.02)
      }
    }
  }
  const data={anchor,triangles}
  const layout={strips,stripTop,stripCounts,lashBase,blinkLeft:0,blinkRight:1,
    lashAtlas:{vertex:strips,uv:new Float32Array(uv),faces:new Uint16Array([0,1,2])}}
  const head={layout,anchor,lashes:new Float32Array(lashBase),raw:[0,0],lashStyle:'LongCurl'}
  const group=new T.Group(),legacy=new T.Mesh()
  legacy.name='Lashes'
  group.add(legacy)
  const strands=lashFibres(group,head,data)
  function update(settings={},pose=head,options={},rim){
    strands.update(pose,{faceFidelity:true,creatorLashes:lashSettings(settings),...options},rim)
    return group.getObjectByName('Articulated lashes')
  }
  return {data,head,group,strands,update}
}

test('both lash rows stay on the rendered skin through unilateral closure and head scaling',()=>{
  const {update,head,strands}=fixture()
  const mesh=update({Clumping:1})
  const {roots,points,segments,widths,verticesPerStrand}=mesh.userData.faceFibers
  const base=points.slice(),read=movingLids()
  const transform=new T.Matrix4().makeRotationY(.49).scale(new T.Vector3(1.23,1.23,1.23)).setPosition(.4,.02,-.14)
  const v=new T.Vector3()
  assert.equal(new Set(roots.map(r=>r.side+':'+r.top)).size,4)
  assert.equal(mesh.userData.fiberLayer,'lash')
  assert.equal(mesh.geometry.attributes.position.count,roots.length*verticesPerStrand)
  assert.equal(mesh.geometry.attributes.color.itemSize,4)
  assert.equal(verticesPerStrand,2*(segments+1))
  for(const blink of [0,.33,.72,1,0]){
    const body=head.anchor.slice()
    for(const id of lids[1][0]){
      body[id*3]+=.001*blink
      body[id*3+1]-=.008*blink
      body[id*3+2]+=.002*blink
    }
    new T.BufferAttribute(body,3).applyMatrix4(transform)
    update({Clumping:1},{...head,raw:[blink,0]},{},read(body,transform))
    assert.ok(points.every(Number.isFinite))
    assert.ok(mesh.geometry.attributes.fiberTangent.array.every(Number.isFinite))
    for(const [i,{j,k,l,u,top,side}] of roots.entries()){
      const root=i*(segments+1),tip=root+segments
      assert.equal(l,0)
      v.fromArray(points,3*root).applyMatrix4(transform)
      for(let axis=0;axis<3;axis++){
        const expected=body[j+axis]*(1-u)+body[k+axis]*u
        assert.ok(Math.abs(v.getComponent(axis)-expected)<.0000005)
      }
      assert.ok(widths[root]>0&&widths[tip]<widths[root]*.1)
      const height=points[3*tip+1]-points[3*root+1]
      if(blink===1&&side===1&&top)assert.ok(height<0)
      if(side===-1)assert.ok(Math.abs(points[3*tip+1]-base[3*tip+1])<.0000005)
    }
  }
  update({Clumping:1})
  assert.deepEqual(points,base)
  strands.dispose()
})

test('pigment and roughness are independent of strand shape, lengths and clumping of the other row',()=>{
  const {head,update,strands}=fixture()
  const mesh=update()
  const {points,roots,colors,widths,segments}=mesh.userData.faceFibers
  const base=points.slice(),defaultColor=colors.slice(),baseWidths=widths.slice()
  assert.ok(defaultColor.every(c=>c>=0&&c<.04),'natural dark lashes have no stray white shafts')
  for(const patch of [{Melanin:.9},{Redness:.8},{Lightness:.9},{DyeColor:[.1,.1,1,1]},{SaltAndPepper:1}]){
    update(patch)
    assert.notDeepEqual(colors,defaultColor)
    assert.deepEqual(points,base)
    assert.deepEqual(widths,baseWidths)
  }
  update({Roughness:.86})
  assert.equal(mesh.material.roughness,.86)
  assert.deepEqual(colors,defaultColor)
  assert.deepEqual(points,base)
  for(const top of [true,false]){
    update({[top?'UpperLength':'LowerLength']:1})
    for(const [i,root] of roots.entries()){
      const offset=i*3*(segments+1)
      assert.deepEqual(points.slice(offset,offset+3),base.slice(offset,offset+3))
      const tip=offset+segments*3
      assert.equal(points[tip+2]!==base[tip+2],top===root.top)
    }
  }
  update({FibreWidth:1})
  assert.ok(widths.every((w,i)=>w>baseWidths[i]))
  update({Clumping:1})
  assert.notDeepEqual(points,base)
  update({},{...head,lashStyle:'ShortSparse'})
  assert.ok(mesh.userData.faceFibers.roots.length<roots.length)
  update()
  assert.deepEqual(mesh.userData.faceFibers.points,base)
  strands.dispose()
})

test('off, card, strand and legacy switches keep exactly the selected representation',t=>{
  const {data,group,head,update,strands}=fixture()
  const oldDocument=globalThis.document,oldImage=globalThis.ImageData
  globalThis.document={createElement:()=>({getContext:()=>({putImageData(){}})})}
  globalThis.ImageData=class {}
  const cards=lashCards(group,head,(g,vertex,src)=>g.attributes.position.array.set(src),data)
  t.after(()=>{
    cards.dispose()
    strands.dispose()
    if(oldDocument===undefined)delete globalThis.document
    else globalThis.document=oldDocument
    if(oldImage===undefined)delete globalThis.ImageData
    else globalThis.ImageData=oldImage
  })
  const source=head.lashes.slice()
  for(const [style,grooms,fidelity,name] of [
    ['LongCurl',true,true,'Articulated lashes'],['LongCurl',false,true,'Eyelash cards'],
    ['none',false,true],['default',false,true,'Articulated lashes'],
    ['LongCurl',true,false,'Articulated lashes'],['none',true,true],
    ['LongCurl',false,false,'Eyelash cards'],['LongCurl',true,true,'Articulated lashes']
  ]){
    const pose={...head,lashStyle:style},settings={bEnableGrooms:grooms}
    const mesh=update(settings,pose,{faceFidelity:fidelity})
    cards.update(pose,{creatorLashes:lashSettings(settings),faceFidelity:fidelity})
    assert.deepEqual(group.children.filter(m=>m.visible).map(m=>m.name),name?[name]:[])
    if(name==='Articulated lashes')assert.equal(!!mesh.userData.faceFibers,fidelity)
    if(name==='Eyelash cards'){
      const card=group.getObjectByName(name).geometry.attributes.position
      assert.equal(!!group.getObjectByName(name).geometry.userData.lashBindings,fidelity)
      if(fidelity)assert.ok(card.getZ(0)>.099)
      else assert.deepEqual(card.array,source)
    }
    assert.deepEqual(head.lashes,source)
  }
})

test('portable ribbons keep their pigment, taper and welded skin weights through a blink',()=>{
  const {data,update,strands}=fixture()
  const mesh=update({Clumping:.65}),{roots,verticesPerStrand,points,widths}=mesh.userData.faceFibers
  const count=data.anchor.length/3,body={baseIndex:Uint16Array.from({length:count},(_,i)=>i),
    indices:data.triangles,uv:new Float32Array(2*count).fill(.2)}
  const skin=new T.BufferGeometry()
  skin.setAttribute('position',new T.BufferAttribute(data.anchor,3))
  const joints=new T.BufferAttribute(new Uint16Array(count*4),4),weights=new T.BufferAttribute(new Float32Array(count*4),4)
  skin.setAttribute('skinIndex',joints)
  skin.setAttribute('skinWeight',weights)
  for(let i=0;i<count;i++){
    joints.setX(i,i%2)
    weights.setX(i,1)
  }
  const bones=[new T.Bone(),new T.Bone()],skeleton=new T.Skeleton(bones)
  const options={faceFidelity:true,fiberOutput:'bake'}
  const exporter=facialHairExport(options,body,skin,skeleton)
  const exported=exporter.collect(mesh,new T.Matrix4())
  const attrs=exported.geometry.attributes
  assert.equal(exporter.manifest.layers[0].missingUV,0)
  assert.equal(exporter.manifest.layers[0].representation,'ribbons')
  assert.deepEqual(attrs.color.array,mesh.geometry.attributes.color.array)
  assert.ok(!attrs.fiberTangent&&!attrs.fiberOffset)
  bones[1].position.y=-.003
  bones[1].updateMatrixWorld()
  const a=new T.Vector3(),b=new T.Vector3()
  for(const [i,{j,k,u}] of roots.entries()){
    const offset=-.003*((1-u)*(j/3%2)+u*(k/3%2))
    for(let id=i*verticesPerStrand;id<(i+1)*verticesPerStrand;id+=2){
      exported.applyBoneTransform(id,a.fromBufferAttribute(attrs.position,id))
      exported.applyBoneTransform(id+1,b.fromBufferAttribute(attrs.position,id+1))
      assert.ok(Math.abs(a.distanceTo(b)-widths[id/2])<.0000001)
      assert.ok(Math.abs((a.y+b.y)/2-points[id*1.5+1]-offset)<.0000001)
    }
  }
  exported.geometry.dispose()
  exported.material.dispose()
  skin.dispose()
  skeleton.dispose()
  strands.dispose()
})

// Exercise the real hierarchy join with empty face weights. Two synthetic
// body joints alternate along the lid, and the guides use neither of them.
function cardRig({anchor,triangles},head){
  const root=new T.Group()
  const bones=Array.from({length:27},(_,i)=>Object.assign(new T.Bone(),{name:i?'bone'+i:'head'}))
  root.add(...bones)
  const base={root,bones,skeleton:new T.Skeleton(bones)}
  const jointNames=bones.map(b=>b.name)
  const identity=new T.Matrix3().toArray()
  const face={jointNames:Array.from({length:JOINTS},(_,i)=>jointNames[i]??'FACIAL_'+i),
    parents:new Uint16Array(JOINTS),joints:new Float32Array(3*JOINTS),bindRot:Array(JOINTS).fill(identity).flat(),
    transform:[1,0,0,0,0,1,0,0,0,0,1,0],skinOffsets:new Uint32Array(LIDS+LASH+1),head:anchor,mask:new Float32Array(HEAD)}
  const body={anchor,jointNames,head:{binding:()=>face},baseIndex:triangles,
    indices:triangles.map((_,i)=>i),uv:new Float32Array(2*triangles.length).fill(.1)}
  const skin={offsets:Uint32Array.from({length:HEAD+1},(_,i)=>i),weights:new Float32Array(HEAD).fill(1),
    jointIds:Uint16Array.from({length:HEAD},(_,i)=>1+i%2)}
  // Separate the portrait follower from the local expression basis.
  anchor.set([.04,1.6,0],9958*3);anchor.set([-.04,1.6,0],15954*3)
  anchor.set([0,1.65,0],2949*3);anchor.set([0,1.55,0],2970*3)
  const transform=new T.Matrix4().makeRotationY(.21).scale(new T.Vector3(1.2,1.2,1.2))
  const positions=new T.BufferAttribute(anchor.slice(),3).applyMatrix4(transform).array
  const projection=new T.Matrix4().makeScale(1.1,.89,.94)
  const m={positions,head,skin,rest:{headProjection:projection.elements}}
  const assembly=joinRig(base,body,m,{})
  const host=new T.BufferGeometry()
  host.setAttribute('position',new T.Float32BufferAttribute(triangles.flatMap(i=>Array.from(positions.subarray(3*i,3*i+3))),3))
  assembly.skin(host,'Fitted body')
  return {body,assembly,positions,host}
}

test('exported cards follow the lid and retain guide bends across morph and skeleton playback',t=>cardPlayback(t,false))
test('interior lash samples retain their UVs and lid motion in a skinned GLB',t=>cardPlayback(t,true))

async function cardPlayback(t,cells){
  const {head,data,strands}=fixture()
  const {body,assembly,positions,host}=cardRig(data,head)
  const {layout,anchor,lashes}=head
  if(cells){
    const cardQuads=[],cardBend=[]
    for(let i=0;i<layout.strips.length;i+=6){
      cardQuads.push(i,i+2,i+3,i+1,i+2,i+4,i+5,i+3)
      cardBend.push(.99996,-.99996)
    }
    layout.lashAtlas=lashSurface({cardQuads,cardBend,carduv:layout.lashAtlas.uv},{...layout,cardvertex:layout.strips})
  }else layout.lashAtlas.vertex=[...layout.strips,0,4] // two extra vertices at UV seams
  const {vertex,fans,faces,uv}=layout.lashAtlas
  const fit=fitLashCards(layout,data),read=movingLids()
  const bind=fit(head),g=new T.BufferGeometry()
  const atlas=positions=>Float32Array.from(Array.from(vertex).flatMap(i=>Array.from(positions.subarray(3*i,3*i+3))))
  const xyz=atlas(bind)
  g.setAttribute('position',new T.BufferAttribute(xyz,3))
  if(fans){
    const n=new Float32Array(xyz.length)
    sampleLashCells(fans,xyz,3)
    lashNormals(fans,xyz,n)
    g.setIndex(new T.BufferAttribute(faces,1))
    g.setAttribute('normal',new T.BufferAttribute(n,3))
    g.setAttribute('uv',new T.BufferAttribute(uv,2))
  }
  g.applyMatrix4(assembly.space.model)
  g.userData.lashBindings=fit.bindings
  const delta=new Float32Array((LIDS+LASH)*3)
  for(const id of lids[1][0])delta.set([.001,-.007,.002],id*3)
  delta[9958*3+1]=.001 // move the expression frame independently of the lid
  for(const id of layout.strips)delta.set([.0003,-.002-.00048*(id%6),.0004],3*(LIDS+id))
  const pose={anchor:anchor.map((v,i)=>v+delta[i]),lashes:lashes.map((v,i)=>v+delta[LIDS*3+i])}
  const moved=positions.slice(),rot=new T.Matrix3().setFromMatrix4(assembly.space.root)
  const p=new T.Vector3(),v=new T.Vector3()
  for(let i=0;i<moved.length;i+=3)p.fromArray(delta,i).applyMatrix3(rot).add(v.fromArray(positions,i)).toArray(moved,i)
  const group=new T.Group()
  follower(anchor,group)(moved,pose.anchor)
  const live=fit(pose,read(moved,group.matrix))
  const zero=new Float32Array(delta.length)
  const shapes=Array.from({length:57},(_,i)=>({name:'pose'+i,delta:i===51||i===56?delta:zero}))
  const out=g.clone()
  portableLashCards(out,fans)
  assembly.skin(out,'Eyelash cards',shapes.slice(0,52))
  assert.equal(out.morphAttributes.position.length,52)
  assembly.skin(out,'Eyelash cards',shapes)
  portableLashCards(out,fans)
  bindLashCards(out,body,host)
  assert.equal(out.userData.lashBindings,undefined)
  assert.equal(g.userData.lashBindings,fit.bindings)
  const mesh=new T.SkinnedMesh(out,new T.MeshStandardMaterial())
  mesh.name='Cards'
  mesh.bind(assembly.skeleton,new T.Matrix4())
  assembly.root.add(mesh)
  const oldReader=globalThis.FileReader
  globalThis.FileReader=class {async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}}
  t.after(()=>{
    if(oldReader)globalThis.FileReader=oldReader
    else delete globalThis.FileReader
    g.dispose();out.dispose();host.dispose();strands.dispose();assembly.skeleton.dispose();mesh.material.dispose()
  })
  const bytes=await new GLTFExporter().parseAsync(assembly.root,{binary:true})
  const {scene}=await new GLTFLoader().parseAsync(bytes,'')
  scene.updateMatrixWorld(true)
  const card=scene.getObjectByName('Cards')
  assert.equal(card.morphTargetInfluences.length,57)
  const played=atlas(live)
  if(fans){
    const expectedUV=uv.slice()
    sampleLashCells(fans,expectedUV,2,true)
    assert.deepEqual(card.geometry.attributes.uv.array,expectedUV)
    assert.notDeepEqual(expectedUV,uv)
    assert.deepEqual(card.geometry.index.array,faces)
    sampleLashCells(fans,played,3,true)
    for(let i=fans.count;i<vertex.length;i++)assert(Math.abs(p.fromBufferAttribute(card.geometry.attributes.normal,i).length()-1)<1e-6)
  }
  for(const id of [51,56]){
    card.morphTargetInfluences[id]=1
    for(let i=0;i<vertex.length;i++){
      p.fromArray(played,3*i).applyMatrix4(group.matrix)
      assert.ok(p.distanceTo(card.getVertexPosition(i,v))<.000001,'morph target missed its fitted column')
    }
    card.morphTargetInfluences[id]=0
  }
  card.skeleton.bones[2].position.y=-.006
  scene.updateMatrixWorld(true)
  const deformed=new Float32Array(vertex.length*3)
  for(const [i,{j,k,u}] of fit.bindings.entries()){
    const shift=-.006*((1-u)*(j/3%2)+u*(k/3%2))
    const expected=out.attributes.position.getY(i)+shift
    assert.ok(Math.abs(card.getVertexPosition(i,v).y-expected)<.000001,'joint motion drifted from its lid')
    v.toArray(deformed,3*i)
  }
  if(fans){
    sampleLashCells(fans,deformed,3,true)
    for(let i=fans.count;i<vertex.length;i++){
      assert(p.fromArray(deformed,3*i).distanceTo(card.getVertexPosition(i,v))<.0000032,'the cell tore under differential joint motion')
    }
  }
}

test('a sparse margin follows intervening skin edges instead of bridging them during motion',()=>{
  const {head,data,strands}=fixture()
  const [a,b]=lids[0][0],mid=4,{anchor}=data
  for(let i=0;i<3;i++)anchor[mid*3+i]=.5*(anchor[3*a+i]+anchor[3*b+i])
  anchor[mid*3+2]+=.0001
  data.triangles.splice(0,3,a,mid,0,mid,b,0)
  const offsets=new Uint32Array(anchor.length/3+1),neighbors=[]
  for(let id=0;id<offsets.length;id++){
    offsets[id]=neighbors.length
    if(id===a)neighbors.push(mid)
    if(id===mid)neighbors.push(b)
  }
  data.topology={offsets,neighbors}
  const layout={...head.layout,lashBase:[anchor[a*3],0,0,anchor[b*3],0,0]}
  const bind=lashBinding(data,layout),move=movingLids(data)
  const posed=anchor.slice()
  posed[3*mid+1]-=.003
  const rim=move(posed,new T.Matrix4())
  for(const across of [.25,.75]){
    const {j,k,u}=bind({cursor:0,top:true,across},0)
    assert.deepEqual([j/3,k/3],across<.5?[a,mid]:[mid,b])
    const dy=(rim[j+1]-anchor[j+1])*(1-u)+(rim[k+1]-anchor[k+1])*u
    assert.ok(Math.abs(dy+.0015)<1e-6)
  }
  strands.dispose()
})

test('GPU lash guides defer CPU expansion until read and preserve exact seeded export samples',t=>{
  const reference=fixture(),preview=fixture()
  const original=globalThis.WebGL2RenderingContext
  t.after(()=>{
    reference.strands.dispose()
    preview.strands.dispose()
    if(original===undefined)delete globalThis.WebGL2RenderingContext
    else globalThis.WebGL2RenderingContext=original
  })
  const style={Clumping:.82,Fan:.3,UpperLength:.65}
  const legacy=reference.update(style).userData.faceFibers
  const expected=legacy.points.slice(),widths=legacy.widths.slice()
  globalThis.WebGL2RenderingContext=class {}
  const mesh=preview.update(style),s=fiberState(mesh)
  assert.equal(mesh.material.defines.FIBER_POSE,3)
  assert.equal(s.pose.count,widths.length)
  const pos=mesh.geometry.attributes.position
  assert.equal(pos.version,0)
  assert.deepEqual(mesh.userData.faceFibers.points,expected)
  assert.deepEqual(mesh.userData.faceFibers.widths,widths)
  assert.equal(pos.version,1)
  const version=mesh.geometry.attributes.color.version
  preview.update(style,{...preview.head,raw:[1,0]})
  assert.equal(pos.version,1)
  assert.equal(mesh.geometry.attributes.color.version,version)
  assert.notDeepEqual(mesh.userData.faceFibers.points,expected)
  assert.equal(pos.version,2)
  preview.update(style,preview.head,{fiberSeed:145})
  const other=mesh.userData.faceFibers
  assert.deepEqual(other.roots,legacy.roots)
  assert.notDeepEqual(other.points,expected)
  assert.notDeepEqual(other.colors,legacy.colors)
  preview.update(style)
  assert.deepEqual(mesh.userData.faceFibers.points,expected)
  assert.deepEqual(mesh.userData.faceFibers.colors,legacy.colors)
})

test('switching off fidelity releases lash pose textures and depth material exactly once',t=>{
  const {update,head,strands}=fixture(),original=globalThis.WebGL2RenderingContext
  globalThis.WebGL2RenderingContext=class {}
  t.after(()=>{
    strands.dispose()
    if(original===undefined)delete globalThis.WebGL2RenderingContext
    else globalThis.WebGL2RenderingContext=original
  })
  const mesh=update(),pose=fiberState(mesh).pose
  let released=0
  for(const resource of [mesh.material,...['groomSkin','groomBindings','groomPath'].map(k=>pose.uniforms[k].value)])
    resource.addEventListener('dispose',()=>released++)
  update({bEnableGrooms:false})
  assert.equal(released,0)
  for(let i=0;i<2;i++)update({},head,{faceFidelity:false})
  assert.equal(released,4)
  assert.equal(mesh.parent,null)
  assert.equal(fiberState(mesh).pose,undefined)
  const restored=update()
  assert.notEqual(mesh,restored)
  assert.ok(fiberState(restored).pose)
})

test('outer upper guides with a low tip stay clear of the open eye and rotate down on blink',()=>{
  const {head,strands,update}=fixture()
  const {layout:{stripTop,stripCounts,lashBase},lashes}=head
  // A long, steeply dipping pair in each outer corner. The low root and
  // negative pitch can combine with a relaxed curl to cross the opening.
  let cursor=0
  for(const [i,top] of stripTop.entries()){
    const steps=stripCounts[i]
    if(top&&Math.abs(lashBase[3*cursor])>.04){
      for(let k=0;k<steps*2;k++){
        const j=3*(cursor+k),side=Math.sign(lashBase[j]),t=Math.floor(k/2)
        lashBase[j]=side*(.045+.0008*(k%2))
        lashes.set([lashBase[j]+side*.002*t,1.606-.002*t,.098+.003*t],j)
      }
    }
    cursor+=2*steps
  }
  const settings={Curl:.25,Clumping:0}
  // Rebind the modified neutral guide positions before the first update.
  const {roots,points,segments}=update(settings).userData.faceFibers
  const corners=roots.flatMap((r,i)=>r.top&&r.along>.9?[i]:[])
  const drop=i=>{
    const base=i*(segments+1)*3+1
    return points[base]-points[base+segments*3]
  }
  try{
    assert.ok(corners.length>=4)
    const opening=corners.map(drop)
    assert.ok(opening.every(d=>d<.00065))
    update({Curl:0})
    assert.ok(corners.every((i,k)=>drop(i)>opening[k]))
    update(settings,{...head,raw:[1,1]})
    assert.ok(corners.every(i=>drop(i)>.001))
  }finally{strands.dispose()}
})
