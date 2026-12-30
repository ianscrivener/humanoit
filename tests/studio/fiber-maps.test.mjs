import test from 'node:test'
import assert from 'node:assert/strict'
import {unzlibSync} from 'fflate'
import {Group,Mesh,MeshStandardMaterial,BufferGeometry,Float32BufferAttribute} from 'three'
import {bakeOutfit} from '../../src/studio/bake.js'
import {tilePixels} from '../../src/studio/material-export.js'
import {bakeFaceGroom,compositeGroom,groomMaps} from '../../src/studio/fiber-maps.js'
import {faceRootLookup,paintRoot} from '../../src/studio/fiber-roots.js'
import {projectFibers} from '../../src/studio/fiber-projection.js'

const uv=[0,0,.5,0,.5,1,0,1]
const position=[0,0,0,.008,0,0,.008,.008,0,0,.008,0]
const index=[0,1,2,0,2,3]
function geometry(coords=uv,indices=index,positions=position){
  return {attributes:{uv:{array:coords},position:{array:positions}},index:{array:indices}}
}
const near=(a,b,e=.0001)=>assert.ok(Math.abs(a-b)<=e,a+' vs '+b)
function curve(from,to,width=.04){
  const point=([x,y,z],t)=>({x,y,z,t,r:width/2,alpha:1})
  return {points:[point(from,0),point(to,1)]}
}
function project(hairs,opts={},g=geometry()){
  return projectFibers(g,hairs,{size:16,mode:'both',reach:2,...opts})
}
function samples(map){
  const list=[]
  map.each((b,j,x,y)=>{
    list.push({x,y,depth:b.depth[j],area:b.coverage[j],dir:b.direction.slice(3*j,3*j+3),
      t:b.t[j],hair:map.segments[b.segment[j]].hair})
  })
  return list
}

test('root binding uses triangle corners on the correct chart and rejects missing UVs',()=>{
  const body={baseIndex:[0,1,2,0,2,3],indices:[0,1,2,3,4,5],tileUV:[0,0,.2,0,.2,1,.3,0,.5,1,.3,1]}
  const locate=faceRootLookup(body)
  const a=locate({j:0,k:9,l:6,u:.5,v:.25})
  assert.deepEqual(a.indices,[3,5,4]);near(a.u,.7);near(a.v,.75)
  assert.equal(locate({j:0,k:3,l:9,u:.5,v:.25}),null)
  assert.equal(locate({j:0,k:3,l:6,u:NaN,v:0}),null)
  assert.deepEqual(locate({j:0,k:3,l:3,u:.5,v:0}).indices,[0,1,2])
  const mask=new Uint8Array(64)
  paintRoot(mask,8,.5/8,6.5/8,2)
  const prior=mask.slice()
  paintRoot(mask,8,.5/8,6.5/8,2)
  assert.deepEqual(mask,prior)
  assert.equal(mask[8],255);assert.equal(mask[9],128);assert.equal(mask[15],0)
})

test('upright and near-upright fibers retain fractional physical area at a chart diagonal',()=>{
  for(const size of [16,32,64])for(const dx of [0,.0001]){
    const h=curve([4,4,0],[4+dx,4,.5])
    const a=samples(project([h],{size}))
    near(a.reduce((s,p)=>s+p.area,0)*(8/size)**2,Math.PI*.02**2,.000015)
    assert.ok(a.every(p=>p.area>0&&p.area<1&&p.dir[2]===127))
    for(const p of a){near(p.t,1);near(p.depth,.371,.002)}
    h.points.splice(1,0,{...h.points[0],x:4+dx*.5,z:.25,t:.5})
    const b=samples(project([h],{size}))
    near(b.reduce((s,p)=>s+p.area,0),a.reduce((s,p)=>s+p.area,0),.00001)
  }
})

test('depth follows the signed interval and the frontmost visible fiber',()=>{
  const above=curve([1,2.25,.5],[7,2.25,.5],.1),below=curve([1,2.25,-.5],[7,2.25,-.5],.1)
  const sample=mode=>samples(project([below,above],{mode})).find(p=>p.x===8)
  const top=sample('both')
  assert.equal(top.hair,above)
  near(top.depth,(2-.55)/4)
  near(top.area,.2,.003)
  near(sample('exterior').depth,.725)
  near(sample('interior').depth,.225)
  assert.equal(sample('interior').hair,below)
  const grazing=curve([1,2.25,2.02],[7,2.25,2.03],.1)
  assert.ok(samples(project([grazing])).some(p=>p.x===8&&p.area>0&&p.depth===0))
  assert.equal(samples(project([above,below],{reach:.4})).length,0)
  assert.ok(samples(project([curve([1,3,-.5],[7,3,1])],{mode:'exterior'})).every(p=>p.x>=5))
})

test('mirrored charts preserve signed direction and only empty gutters receive padding',()=>{
  const patch=geometry([0,0,.2,0,.2,1,.5,0,.3,0,.5,1],[0,1,2,3,4,5],
    [0,0,0,.004,0,0,.004,.004,0,.004,0,0,.004,0,.004,.004,.004,0])
  const h=curve([3.8,1,1],[3.8,1,2])
  const a=project([h],{reach:.5},patch),b=project([h],{reach:.5,padding:3},patch)
  const left=samples(a),right=samples(b)
  assert.deepEqual(left,right.filter(p=>p.area>0))
  assert.ok(left.length&&left.every(p=>p.dir[0]===-127))
  assert.ok(right.some(p=>!p.area&&!b.skin[p.y*16+p.x]))
  assert.ok(right.every(p=>p.area||!b.skin[p.y*16+p.x]))
  const overlap=project([h],{},geometry(uv,[0,1,2,0,1,2]))
  assert.ok(overlap.overlaps>0)
})

function stage(){
  const group=new Group(),face=new Group()
  group.add(face)
  group.position.y=.001;group.updateMatrix()
  const body={baseIndex:[0,1,2,3],indices:index,uv:uv.map((v,i)=>i%2?v:v*2)}
  function add(layer,tip=6,shaved=false){
    const mesh=new Mesh(new BufferGeometry(),new MeshStandardMaterial({roughness:.37}))
    face.add(mesh)
    const roots=[{id:71,j:0,k:6,l:9,u:3/8,v:3/8}]
    mesh.userData.faceFibers={layer,segments:1,roots:shaved?[]:roots,shavedRoots:shaved?roots:[],shaved,
      points:Float32Array.of(.003,.005,0,tip*.001,.005,.0002),widths:Float32Array.of(.00008,.00004),
      colors:Float32Array.of(0,0,0),shavedColors:Float32Array.of(.2,.05,.02)}
    return mesh
  }
  return {figure:{body,portrait:{face,group}},look:{faceFidelity:true,fiberRootSize:512,fiberBakePadding:0},add}
}
function png(entry){
  const {png:bytes,bits,size}=entry
  const head=new DataView(bytes.buffer,bytes.byteOffset)
  assert.equal(head.getUint32(16),size);assert.equal(head.getUint32(20),size)
  assert.equal(bytes[24],bits)
  const channels=bytes[25]===2?3:1
  const raw=unzlibSync(bytes.subarray(41,41+head.getUint32(33)))
  const view=new DataView(raw.buffer,raw.byteOffset)
  const stride=size*channels*bits/8+1
  assert.equal(raw.length,stride*size)
  return (x,y,k=0)=>{
    const i=y*stride+1+(x*channels+k)*bits/8
    return bits===16?view.getUint16(i):raw[i]
  }
}
const maps=groom=>Object.fromEntries(Array.from(groomMaps(groom),entry=>[entry.name,png(entry)]))

test('combing keeps root channels fixed and reverses direction and shaft coverage',()=>{
  const s=stage(),brow=s.add('brows')
  s.add('mustache')
  const all=maps(bakeFaceGroom(s,geometry(),128))
  s.look.fiberBakeGroup='brows'
  const right=maps(bakeFaceGroom(s,geometry(),128))
  brow.userData.faceFibers.points[3]=.0005
  const left=maps(bakeFaceGroom(s,geometry(),128))
  const root=all.GroomRoots(192,128,2)
  assert.ok(root>0)
  assert.equal(root,all.GroomRoots(192,128,1))
  assert.equal(right.GroomRoots(192,128,1),0)
  assert.equal(root,left.GroomRoots(192,128,2))
  assert.equal(right.GroomCoverage(24,32),0)
  assert.ok(left.GroomCoverage(24,32)>0)
  assert.equal(left.GroomCoverage(85,32),0)
  assert.ok(right.GroomCoverage(85,32)>0)
  assert.ok(right.GroomDirection(85,32)>240)
  assert.ok(left.GroomDirection(24,32)<16)
  assert.equal(right.GroomAttributes(85,32),3)
  assert.equal(right.GroomAttributes(85,32,2),3)
  assert.equal(right.GroomPigment(85,32),0)
  near(right.GroomMaterial(85,32)/255,.37,.003)
  near(right.GroomRootUV(85,32)/65535,.375)
  near(right.GroomRootUV(85,32,1)/65535,.75)
  assert.ok(right.GroomRootUV(85,32,2)>right.GroomRootUV(60,32,2))
  assert.equal(right.GroomDepth(65,96),65535)
})

test('shaved retains only root influence, while disabled exports omit the groom',()=>{
  const s=stage()
  s.add('beard',3,true)
  const groom=bakeFaceGroom(s,geometry(),64)
  const m=maps(groom)
  assert.equal(samples(groom.atlas).length,0)
  assert.ok(m.GroomShaved(192,128)>0)
  assert.equal(m.GroomRoots(192,128),m.GroomShaved(192,128))
  const base=new Uint8Array(64*64*4).fill(255)
  compositeGroom(groom,[base],64)
  assert.ok(base[4*(48*64+24)]<255)
  assert.equal(base[4*(16*64+24)],255)
  s.look.fiberOutput='none'
  assert.equal(bakeFaceGroom(s,geometry(),64),undefined)
  s.look.faceFidelity=false;s.look.fiberOutput='bake'
  assert.equal(bakeFaceGroom(s,geometry(),64),undefined)
})

test('GLB composites only the baked representation, retaining lashes as geometry',()=>{
  const s=stage()
  s.add('lashes')
  const brow=s.add('brows')
  for(const mode of ['strands','both','none']){
    s.look.fiberOutput=mode
    assert.equal(bakeFaceGroom(s,geometry(),64,true),undefined)
  }
  s.look.fiberOutput='bake';s.look.fiberBakeGroup='beard'
  const groom=bakeFaceGroom(s,geometry(),64,true)
  assert.equal(groom.hairs.length,1)
  assert.equal(groom.hairs[0].group,3)
  const base=new Uint8Array(128*64*4).fill(255),rough=base.slice()
  compositeGroom(groom,[base,rough],128)
  assert.ok(base[4*(48*128+36)]<255)
  assert.ok(rough[4*(48*128+36)+1]<255)
  assert.equal(base[4*(48*128+100)],255)
  brow.userData.faceFibers.roots[0].l=1234
  const invalid=bakeFaceGroom(s,geometry(),64,true)
  assert.match(invalid.descriptor.warnings[0],/missing root/)
  assert.equal(maps(invalid).GroomRoots(0,511,2),0)
})

test('fine pale crossings retain their identity without turning the whole tuft white',()=>{
  const dark=curve([1,2.25,.5],[7,2.25,.5],.3)
  const fine=curve([4.25,1,.8],[4.25,6,.8],.01)
  for(const p of dark.points)p.pigment=[0,0,0]
  for(const p of fine.points)p.pigment=[1,1,1]
  dark.roughness=.4;fine.roughness=.8
  for(const order of [[fine,dark],[dark,fine]]){
    const atlas=project(order)
    const hit=samples(atlas).find(p=>p.x===8&&p.y===11)
    assert.equal(hit.hair,fine)
    near(hit.area,.608,.01)
    const base=new Uint8Array(16*16*4).fill(255),rough=base.slice()
    for(let i=0;i<base.length;i+=4)base[i]=base[i+1]=base[i+2]=0
    compositeGroom({atlas,retained:[],hairs:[],geometry:geometry()},[base,rough],16)
    const i=4*(4*16+8)
    near(base[i],39,2)
    near(rough[i+1],164,3)
  }
})

test('translucent fuzz admits underlying pigment and keeps opacity distinct from area',()=>{
  const s=stage(),fuzz=s.add('vellus')
  fuzz.material.opacity=.36
  const {atlas}=bakeFaceGroom(s,geometry(),64)
  atlas.each((b,i)=>near(b.opacity[i],b.coverage[i]*.36))
  const light=curve([1,2.25,.8],[7,2.25,.8],.1)
  const dark=curve([1,2.25,.5],[7,2.25,.5],.1)
  for(const p of light.points){p.pigment=[1,1,1];p.alpha=.36}
  for(const p of dark.points)p.pigment=[0,0,0]
  const map=project([dark,light])
  map.each((b,j)=>{
    near(b.opacity[j],b.coverage[j])
    near(b.blend[5*j],b.coverage[j]*.36,.0005)
  })
})

test('expression channels and bare tint belong only to the active face pass',()=>{
  const s=stage(),g=new BufferGeometry()
  const live=new Float32BufferAttribute(new Float32Array(12).fill(.5),3)
  g.setAttribute('position',new Float32BufferAttribute(position,3))
  g.setAttribute('uv',new Float32BufferAttribute(uv,2))
  g.setIndex(index)
  s.figure.body.engine='epic'
  s.figure.portrait.bareTint=()=>new Float32Array(12).fill(1)
  s.figure.surface={attributes:{pigment:live},uniforms:{lashShadow:{value:1}},attrs:'',assign:'',
    overrides:{pending:false},motion:{active:true}}
  s.look.fiberOutput='none'
  const seen=[]
  s.renderer={
    capabilities:{maxTextureSize:8192},getRenderTarget(){},setRenderTarget(){},
    getClearAlpha(){},getClearColor(){},setClearColor(){},
    render(mesh){
      const {bakeOutput,lashShadow}=mesh.material.uniforms
      seen.push([bakeOutput.value,lashShadow.value,mesh.geometry.attributes.pigment.getX(0)])
    },
    readRenderTargetPixels(target,x,y,w,h,pixels){pixels.fill(255)}
  }
  const face=bakeOutfit(s,g,32,{tile:0})
  assert.equal(face.maps.length,6)
  assert.deepEqual(seen,Array.from({length:6},(_,i)=>[i,0,1]))
  assert.equal(live.getX(0),.5)
  assert.equal(s.figure.surface.uniforms.lashShadow.value,1)
  assert.equal(bakeOutfit(s,g,32,{tile:1}).maps.length,4)
  s.look.fiberOutput='strands'
  s.add('beard')
  const preview=bakeOutfit(s,g,32,{tile:0,preview:true})
  assert.equal(preview.maps.length,3)
  assert.equal(preview.composite.length,2)
  assert.equal(preview.motion,false)
  s.look.faceFidelity=false
  assert.equal(bakeOutfit(s,g,32,{tile:0}).maps.length,4)
  assert.deepEqual(seen.at(-1),[3,1,.5])
  assert.deepEqual([...tilePixels(new Uint8Array(4),1,1,'ExpressionSlope',null)],[128,128,0,255])
  s.figure.surface.overrides.pending=true
  assert.throws(()=>bakeOutfit(s,g,32,{tile:0}),/still loading/)
})

test('incompatible topology fails before projection and missing color stays distinguishable from black',()=>{
  const s=stage(),mesh=s.add('brows')
  const g=geometry()
  assert.throws(()=>bakeFaceGroom(s,geometry(uv,index.slice(0,3)),32),/matching UV/)
  mesh.userData.faceFibers.colors=null
  const groom=bakeFaceGroom(s,g,64)
  const m=maps(groom)
  assert.equal(m.GroomAttributes(35,16,2),2)
  const base=new Uint8Array(64*64*4).fill(200),rough=base.slice()
  compositeGroom(groom,[base,rough],64)
  assert.ok(base.every(value=>value===200))
})

test('GLB geometry modes preserve lower-face contact without baking the shafts twice',()=>{
  const width=128,root=4*(48*width+24),tip=4*(48*width+45)
  function bake(s,mode,shade){
    s.look.fiberOutput=mode
    s.look.beardStubbleShade=shade
    const groom=bakeFaceGroom(s,geometry(),64,true)
    const base=new Uint8Array(width*64*4).fill(255),rough=base.slice()
    if(groom)compositeGroom(groom,[base,rough],width)
    return {groom,base,rough}
  }
  for(const layer of ['beard','mustache']){
    const s=stage()
    s.add(layer)
    s.look[layer+'RootShadow']=0
    const bare=bake(s,'none',100)
    assert.equal(bare.groom,undefined)
    const baked=bake(s,'bake',100)
    assert.ok(baked.base[tip]<255)
    for(const mode of ['strands','both']){
      const exposed=bake(s,mode,100)
      assert.ok(exposed.base[root]<255)
      assert.equal(exposed.base[tip],255)
      assert.deepEqual(exposed.rough,bare.rough)
      assert.deepEqual(bake(s,mode,0).base,bare.base)
      assert.equal(exposed.groom.hairs.length,0)
      assert.equal(exposed.groom.retained.length,0)
      assert.equal(samples(exposed.groom.atlas).length,0)
      assert.equal(exposed.groom.descriptor.layers[layer].contacts,1)
      assert.equal(exposed.groom.descriptor.layers[layer].shaved,0)
      // An off-axis root pixel sees the halo but no shaft in either mode.
      assert.equal(exposed.base[root-4*3],baked.base[root-4*3])
    }
  }
})

test('diameter edits control contact pigment on exposed and shaved follicles',()=>{
  for(const layer of ['beard','mustache','vellus','brows'])for(const shaved of [true,false]){
    if(layer==='brows'&&!shaved)continue
    const s=stage(),mesh=s.add(layer,6,shaved)
    const {roots,shavedRoots}=mesh.userData.faceFibers
    const root=shaved?shavedRoots[0]:roots[0]
    s.look.fiberOutput='strands'
    s.look[layer==='vellus'?'fuzzRootShadow':layer==='brows'?'browRootShadow':layer+'RootShadow']=100
    function strength(mm){
      root.diameter=mm
      const groom=bakeFaceGroom(s,geometry(),128,true)
      const base=new Uint8Array(256*128*4).fill(255)
      compositeGroom(groom,[base],256)
      return base.reduce((sum,v)=>sum+255-v,0)
    }
    const fine=strength(.009),thick=strength(.18)
    assert.ok(thick>fine*4,layer+' '+(shaved?'shaved':'exposed')+' '+fine+' → '+thick)
  }
})

test('solid and omitted game brows skip skin projection without changing baked beards',()=>{
  const s=stage()
  for(const layer of ['lashes','brows','beard'])s.add(layer)
  s.look.fiberOutput='bake'
  for(const gameCards of ['solid','omit']){
    s.look.gameCards=gameCards
    const groom=bakeFaceGroom(s,geometry(),64,true)
    assert.deepEqual(Object.keys(groom.descriptor.layers),['beard'])
    assert.equal(groom.hairs.length,1)
  }
})
