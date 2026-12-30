import test from 'node:test'
import assert from 'node:assert/strict'
import {unzipSync,strFromU8,unzlibSync} from 'fflate'
import {Group,Quaternion,Vector3} from 'three'
import {chunks} from '../../src/rig/sparse.js'
import {N,stride,settings} from '../../src/hair-studio/curves.js'
import {buildLocks} from '../../src/hair-studio/locks/build.js'
import {gamePackage,staticMesh} from '../../src/hair-studio/locks/game.js'
import {withBakedHair} from '../../src/hair-studio/bake.js'
import {frameFringe,midCoverage} from '../../src/hair-studio/locks/game-core.js'
import {gameRig,clipFor} from '../../src/hair-studio/locks/game-rig.js'

const count=96
const fibers={out:new Float32Array(count*stride),ids:new Uint16Array(count),
  cut:'custom',holds:Float32Array.of(.25,.25),zones:Uint8Array.of(2,2),
  keys:Uint32Array.from({length:count},(_,i)=>i)}
for(let i=0;i<count;i++){
  const side=i%2?1:-1
  fibers.ids[i]=i%2
  for(let j=0;j<N;j++){
    const t=j/(N-1)
    fibers.out.set([side*(.035+.055*Math.sin(t*2.1)+.004*Math.sin(i)),1.72-.24*t,
      .01+.002*(i>>1)+.005*Math.sin(t*9)],i*stride+j*3)
  }
}
const look={hairColor:'#d6bc81',groom:{...settings('custom'),edits:[{op:'Tint',hits:[[0,1]]}]}}
const bake=buildLocks(fibers)
const size=4*bake.clusters.groups.length*N
const motion=[new Float32Array(size),Float32Array.from({length:size},(_,i)=>i%4?0:.012*(Math.floor(i/4)%N)/(N-1))]
const options={motion,fps:25,clipName:'Shoulder turn'}

function read({json,bin},index){
  const a=json.accessors[index],v=json.bufferViews[a.bufferView]
  const array=({5121:Uint8Array,5123:Uint16Array,5126:Float32Array})[a.componentType]
  return new array(bin.buffer,bin.byteOffset+v.byteOffset,v.byteLength/array.BYTES_PER_ELEMENT)
}

test('game archive has bounded self-contained levels with independent skins and valid PNG coverage',async()=>{
  const source=fibers.out.slice(),original=bake.cards.positions.slice()
  const files=unzipSync(await gamePackage(bake,fibers,look,'../Bob/../../bad',options))
  assert.deepEqual(Object.keys(files).sort(),['README.txt','crowd.glb','manifest.json','mid.glb','near.glb'])
  assert.deepEqual(fibers.out,source)
  assert.deepEqual(bake.cards.positions,original)
  const manifest=JSON.parse(strFromU8(files['manifest.json']))
  assert.equal(manifest.motion.duration,.04)
  assert.equal(manifest.motion.sample,false)
  assert.deepEqual(manifest.levels.map(l=>l.budget),[3000,1500,500])
  for(const level of manifest.levels){
    const glb=chunks(files[level.file]),{json,bin}=glb
    assert.equal(json.buffers[0].byteLength,bin.length)
    assert.equal(json.extensionsRequired,undefined)
    assert.equal(json.images.length,level.textures)
    assert.equal(json.meshes[0].primitives.length,level.id==='crowd'?1:2)
    const bytes={near:6291456,mid:1572864,crowd:65536}
    assert.equal(level.textureBytesRGBA8BaseLevel,bytes[level.id])
    for(const v of json.bufferViews){
      assert.equal(v.byteOffset%4,0)
      assert.ok(v.byteOffset+v.byteLength<=bin.length)
    }
    for(const [k,image] of json.images.entries()){
      const v=json.bufferViews[image.bufferView]
      const png=bin.subarray(v.byteOffset,v.byteOffset+v.byteLength)
      assert.deepEqual([...png.slice(0,8)],[137,80,78,71,13,10,26,10])
      const data=new DataView(png.buffer,png.byteOffset,png.byteLength)
      const w=[level.coreTextureSize,level.textureSize,level.directionSize][k]
      assert.equal(data.getUint32(16),w)
      assert.equal(data.getUint32(20),w)
      assert.equal(data.getUint8(25),k===2?6:level.id==='crowd'?0:4)
      const rows=unzlibSync(png.subarray(41,41+data.getUint32(33)))
      assert.equal(rows.length,(1+w*(k===2?4:level.id==='crowd'?1:2))*w)
      if(k===1){
        let opaque=0
        for(let y=0;y<w;y++)for(let x=0;x<w;x++)if(rows[y*(w*2+1)+2*x+2]>=.24*255)opaque++
        assert.ok(opaque>5&&opaque<w*w)
      }
    }
    assert.deepEqual(json.extensionsUsed,level.id==='crowd'?undefined:['KHR_materials_anisotropy'])
    assert.equal(json.materials[0].extensions,undefined)
    if(level.id!=='crowd')assert.equal(json.materials[1].extensions.KHR_materials_anisotropy.anisotropyTexture.index,2)
    let vertices=0
    for(const primitive of json.meshes[0].primitives){
      const a=primitive.attributes,n=json.accessors[a.POSITION].count
      vertices+=n
      assert.ok(read(glb,primitive.indices).every(i=>i<n))
      assert.ok(read(glb,a.POSITION).every(v=>Math.abs(v)<.5))
      for(const id of Object.values(a))assert.equal(json.accessors[id].count,n)
      const normals=read(glb,a.NORMAL),tangents=a.TANGENT===undefined?null:read(glb,a.TANGENT)
      assert.equal(!!tangents,primitive.material===1)
      for(let i=0;i<n;i++){
        const [x,y,z]=normals.subarray(3*i,3*i+3)
        assert.ok(Math.abs(Math.hypot(x,y,z)-1)<1e-5)
        if(!tangents)continue
        const [u,v,w,h]=tangents.subarray(4*i,4*i+4)
        assert.ok(Math.abs(Math.hypot(u,v,w)-1)<1e-5)
        assert.ok(Math.abs(x*u+y*v+z*w)<1e-5)
        assert.equal(Math.abs(h),1)
      }
      if(!level.animatedJoints){assert.equal(a.JOINTS_0,undefined);continue}
      const weights=read(glb,a.WEIGHTS_0)
      for(let i=0;i<weights.length;i+=4)assert.equal(weights[i]+weights[i+1]+weights[i+2]+weights[i+3],255)
      assert.ok(read(glb,a.JOINTS_0).every(j=>j<=level.animatedJoints))
    }
    assert.equal(level.vertices,vertices)
    assert.ok(vertices<=level.budget)
    if(level.id==='crowd'){
      assert.ok(!json.animations&&!json.skins&&json.materials.length===1)
      assert.equal(json.materials[0].alphaMode,undefined)
      continue
    }
    assert.equal(json.materials[1].alphaMode,level.id==='near'?'BLEND':'MASK')
    assert.ok(level.animatedJoints>0&&level.animatedJoints<=(level.id==='near'?16:4))
    assert.equal(json.skins[0].joints.length,level.animatedJoints+1)
    const animation=json.animations[0]
    assert.equal(animation.name,options.clipName)
    assert.equal(animation.channels.length,2*level.animatedJoints)
    assert.ok(animation.channels.every(c=>c.target.node!==json.skins[0].skeleton))
    const p=read(glb,animation.samplers[0].output)
    assert.ok(p[3]>p[0])
  }
})

test('static cards keep fitted portrait coordinates and the actual coverage atlas after export disposal',()=>{
  const mesh=staticMesh(bake,fibers,look)
  assert.deepEqual(mesh.geometry.attributes.position.array,bake.cards.positions)
  assert.notEqual(mesh.geometry.attributes.position.array,bake.cards.positions)
  assert.equal(mesh.material.transparent,true)
  assert.equal(mesh.material.depthWrite,false)
  const disposed=[]
  for(const item of [mesh.material,mesh.geometry,mesh.material.map,mesh.material.anisotropyMap])
    item.addEventListener('dispose',()=>disposed.push(item))
  const pixels=mesh.material.map.image.data
  assert.ok(bake.cards.atlas.coverage.every((v,i)=>i%4||pixels[i+3]===v))
  mesh.dispose()
  assert.equal(disposed.length,4)
})

test('an example is explicit, an incompatible supplied clip is rejected',async()=>{
  const clip=clipFor(bake.clusters.groups.length,{})
  assert.equal(clip.sample,true)
  const {bones}=gameRig(bake,clip,true)
  assert.ok(bones[1].translations[45]>bones[1].translations[0])
  await assert.rejects(gamePackage(bake,fibers,look,'Bad',{motion:[new Float32Array(1),motion[1]]}),/animation/)
})

test('a 10 Hz periodic clip closes at exactly five seconds and a labeled solver sample stays untouched',()=>{
  const count=bake.clusters.groups.length
  const frames=Array.from({length:50},(_,i)=>motion[i%2])
  const clip=clipFor(count,{motion:frames,fps:10,loop:true})
  assert.equal(frames.length,50)
  assert.equal(clip.loop,true)
  assert.equal((clip.count-1)/clip.fps,5)
  assert.equal(clip.motion[50],frames[0])
  const {bones}=gameRig(bake,clip,true)
  for(const b of bones.slice(1)){
    assert.deepEqual(b.translations.slice(0,3),b.translations.slice(-3))
    assert.deepEqual(b.rotations.slice(0,4),b.rotations.slice(-4))
  }
  const sample=clipFor(count,{motion:frames,sample:true})
  assert.equal(sample.sample,true)
  assert.equal(sample.loop,false)
  assert.deepEqual(gameRig(bake,sample,true).bones[1].translations,bones[1].translations.slice(0,-3))
})

test('fixed tips stay on the head joint when a neighboring chain swings',()=>{
  const frames=motion.map(a=>a.slice())
  frames[1].fill(0,(N-1)*4,N*4)
  const rig=gameRig(bake,clipFor(bake.clusters.groups.length,{motion:frames}),true)
  const {weights,joints}=rig.bind({lockIds:[0,1],stations:[23,23]})
  assert.deepEqual([...weights.slice(0,4)],[255,0,0,0])
  assert.deepEqual([...joints.slice(0,4)],[0,0,0,0])
  assert.ok(joints[5]>0&&weights[5]===255)
})

test('coverage edits scale the fitted mask without changing the cached atlas',()=>{
  const source=bake.cards.atlas.coverage.slice()
  const mesh=staticMesh(bake,fibers,{...look,groom:{...look.groom,coverage:35}})
  const reduced=mesh.material.map.image.data
  assert.ok(source.some((v,i)=>i%4===0&&v>reduced[i+3]))
  assert.deepEqual(source,bake.cards.atlas.coverage)
  mesh.dispose()
})

test('a shell edge across a stationary and swinging lock shares continuous weights',()=>{
  const centers=new Float32Array(N*2*3)
  const frame=new Float32Array(N*2*4)
  for(let i=0;i<2*N;i++){
    const t=(i%N)/(N-1)
    centers.set([i<N?-.006:.006,1.68-.34*t,.01],i*3)
    if(t>.4)frame[i*4]=i<N?.18*t:-.16*t
  }
  const rig=gameRig({clusters:{groups:[[0],[1]]},rig:{frames:{centers}}},
    clipFor(2,{motion:[new Float32Array(frame.length),frame]}),true)
  const pivots=[new Vector3()],rotations=[new Quaternion()]
  for(const {parent,rest,translations,rotations:track} of rig.bones.slice(1)){
    const pos=new Vector3().fromArray(translations,3).applyQuaternion(rotations[parent]).add(pivots[parent])
    const rot=new Quaternion().fromArray(track,4).premultiply(rotations[parent])
    assert.ok(pos.distanceTo(rest)<.03601)
    assert.ok(rot.angleTo(rotations[0])<.09001)
    pivots.push(pos)
    rotations.push(rot)
  }
  assert.ok(pivots.at(-1).distanceTo(rig.bones.at(-1).rest)>.03)
  // The nearest source station changes abruptly across an edge only
  // 5 mm wide, a case that used to stretch the edge by over 100 mm.
  const geo={positions:[-.0025,1.39,.01,.0025,1.39,.01],lockIds:[0,1],stations:[7,22]}
  const {joints,weights}=rig.bind({...geo,streaks:true})
  const diff=new Int16Array(rig.bones.length)
  for(let j=0;j<8;j++)diff[joints[j]]+=weights[j]*(j<4?1:-1)
  assert.ok(diff.reduce((s,x)=>s+Math.abs(x),0)<40)
  assert.ok(joints[0]>0&&joints[4]>0)
  const contour=rig.bind(geo)
  assert.deepEqual([...contour.weights.slice(0,4)],[255,0,0,0])
  assert.equal(contour.joints[0],0)
  assert.ok(contour.joints[4]>0)
})

test('the frontal contour follows the fitted shell without lifting its root or moving rear locks',()=>{
  const core={positions:Float32Array.of(-.05,1.69,.10,.05,1.69,.10,.03,1.70,.11),indices:[0,1,2]}
  const cards={positions:Float32Array.of(
    -.02,1.70,.08,.01,1.70,.08,-.02,1.68,.09,.01,1.68,.09,
    -.02,1.70,-.08,.01,1.70,-.08,-.02,1.68,-.09,.01,1.68,-.09),
    cards:[{first:0,count:4,columns:2},{first:4,count:4,columns:2}]}
  const before=cards.positions.slice()
  frameFringe(cards,core)
  assert.deepEqual(cards.positions.slice(0,6),before.slice(0,6))
  assert.deepEqual(cards.positions.slice(12),before.slice(12))
  assert.ok(cards.positions[8]>before[8]&&cards.positions[8]-before[8]<.01201)
  assert.ok(cards.positions[7]>before[7]&&cards.positions[7]-before[7]<.01301)
  assert.equal(cards.positions[11],cards.positions[8])
})

test('mid-distance masks retain loose sections and neighbors in shell gaps while suppressing chips over the cap',()=>{
  const core={positions:Float32Array.of(-.4,1.4,0,.4,1.4,0,0,1.95,0),indices:[0,1,2]}
  const positions=Float32Array.of(-.01,1.62,.04,.01,1.62,.04,
    .025,1.62,.01,.045,1.62,.01,.14,1.62,.01,.16,1.62,.01,.14,1.49,.01,.16,1.49,.01)
  const cards={positions,cards:[{first:0,count:2,columns:2},{first:2,count:6,columns:2}]}
  assert.deepEqual([...midCoverage(cards,core)],[1,1,1,1,0,0,1,1])
})

// A static viewport retains the last rendered frame until the stage is redrawn.
// Use the real fitted-card mesh and Three scene objects, not a private groom.
for(const outcome of ['success','cancel','error']){
  test(`baked export restores and renders the original groom on ${outcome}`,async()=>{
    const parent=new Group(),root=new Group(),renders=[]
    parent.add(root)
    const studio={root,locks:bake,ensureLocks:async()=>bake,view:{fibers}}
    const ctx={s:{look},stage:{figure:{studio},render(){renders.push({visible:root.visible,children:parent.children.length})}}}
    const failure=new Error('export failed')
    const action=()=>withBakedHair(ctx,async()=>{
      assert.equal(root.visible,false)
      assert.equal(parent.children.length,2)
      ctx.stage.render()
      if(outcome==='error')throw failure
      return outcome==='success'
    })
    if(outcome==='error')await assert.rejects(action,(err)=>err===failure)
    else assert.equal(await action(),outcome==='success')
    assert.equal(root.visible,true)
    assert.deepEqual(parent.children,[root])
    assert.deepEqual(renders,[{visible:false,children:2},{visible:true,children:1}])
  })
}

test('baked export does not refresh or change a deliberately hidden groom',async()=>{
  const parent=new Group(),root=new Group();root.visible=false;parent.add(root)
  const ctx={s:{look},stage:{figure:{studio:{root,ensureLocks(){assert.fail('hidden groom was baked')}}},render(){assert.fail('unnecessary redraw')}}}
  assert.equal(await withBakedHair(ctx,()=>42),42)
  assert.equal(root.visible,false)
  assert.deepEqual(parent.children,[root])
})
