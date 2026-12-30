import test from 'node:test'
import assert from 'node:assert/strict'
import {triangulate} from '../../src/character/surface.js'
import {registerHooks} from 'node:module'
import {normals} from '../../src/math/mesh.js'
import {readOBJ} from '../../src/conform/geometry.js'
import {surfaceTemplate,nativeChart} from '../../src/conform/surface-template.js'
import {flowShading,surfaceFlow} from '../../src/character/surface-flow.js'
import {installSurfaceFlow} from '../../scripts/character-runtime/surface-flow.mjs'

// Two stretched hexagon halves with an outer ring. Each endpoint of the
// shared edge has four incident quads. The ring stays fixed.
function patch(){
  const points=[[0,1.4],[.85,.7],[.85,-.7],[0,-1.4],[-.85,-.7],[-.85,.7]]
  const xy=points.concat(points.map(([x,y])=>[2*x,2*y]))
  const originMesh=Float32Array.from(xy.flatMap(([x,y])=>[.001*x,.001*y,0]))
  const faces=[0,1,2,3,3,4,5,0]
  for(let k=0;k<6;k++)faces.push((k+1)%6,k,k+6,(k+1)%6+6)
  const quads=Uint32Array.from(faces),diagonal=Uint8Array.of(1,1,0,0,0,0,0,0)
  const triangles=triangulate(quads,diagonal)
  return {surfaceFlow:1,surfaceFit:true,vertexCount:12,headEnd:12,quads,diagonal,triangles,originMesh,
    base:originMesh.map(v=>v*100),indices:triangles.slice(),baseIndex:Uint32Array.from(xy,(_,i)=>i),
    uv:Float32Array.from(xy.flatMap(([x,y])=>[.25+x*.01,.5+y*.02])),liningFaces:Uint32Array.of(4,6,8,10,12,14)}
}

test('rotation replaces an interior edge, keeping both outside triangles and the original chart addressable',()=>{
  const input=patch(),before=structuredClone(input)
  const out=surfaceFlow(input)
  assert.deepEqual(input,before)
  assert.deepEqual([...out.quads.slice(0,8)],[1,2,3,4,4,5,0,1])
  assert.deepEqual([...out.triangles.slice(0,12)],[1,2,3,1,3,4,4,5,0,4,0,1])
  assert.deepEqual(out.triangles.slice(12),input.triangles.slice(12))
  assert.deepEqual(out.indices.map(i=>input.baseIndex[i]),out.triangles)
  assert.equal(out.chartSource.triangles,input.triangles)
  assert.equal(out.chartSource.quads,input.quads)
  assert.equal(out.chartSource.indices,input.indices)
  assert.deepEqual(surfaceFlow(input),out)
  assert.throws(()=>surfaceFlow({...input,...out}),/surface flow/)
})

test('a cut, a material boundary, folded UVs or a nonplanar patch blocks the edge rotation',()=>{
  for(const change of [
    a=>a.headEnd=6,
    a=>a.liningFaces[0]=0,
    a=>a.uv[2]+=.01,
    a=>a.uv[3]=.1,
    a=>a.originMesh[2]=.0002,
    a=>a.base[2]=.02,
    a=>{
      a.indices[6]=12
      a.baseIndex=Uint32Array.of(...a.baseIndex,3)
      a.uv=Float32Array.of(...a.uv,...a.uv.slice(6,8))
    }
  ]){
    const a=patch()
    change(a)
    const out=surfaceFlow(a)
    assert.deepEqual(out.quads,a.quads)
    assert.deepEqual(out.indices.map(i=>a.baseIndex[i]),out.triangles)
  }
})

test('the fitted diagonal can change while the quad and every vertex remain fixed',()=>{
  const a=patch()
  a.quads=Uint32Array.of(0,1,3,4)
  a.diagonal=Uint8Array.of(0)
  a.triangles=triangulate(a.quads,a.diagonal)
  a.indices=a.triangles.slice()
  a.headEnd=6
  a.liningFaces=[]
  const out=surfaceFlow(a)
  assert.deepEqual(out.quads,a.quads)
  assert.deepEqual([...out.triangles],[0,1,4,1,3,4])
  a.indices[3]=12
  a.baseIndex=Uint32Array.of(...a.baseIndex,0)
  a.uv=Float32Array.of(...a.uv,...a.uv.slice(0,2))
  assert.deepEqual(surfaceFlow(a).indices,a.indices)
})

test('only fitted profiles opt in, with no index tables in the private point format',()=>{
  const body=patch()
  delete body.surfaceFlow
  assert.equal(surfaceFlow(body),undefined)
  const spec={body:{surfaceFit:1},geometry:{blocks:[1,2,3]}}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(spec))]])
  assert.throws(()=>installSurfaceFlow({body:{},assets}),/fitted materials/)
  installSurfaceFlow({body,assets})
  assert.deepEqual(JSON.parse(assets.get('model.json')),{...spec,body:{surfaceFit:1,surfaceFlow:1}})
  assert.throws(()=>installSurfaceFlow({body,assets}),/fitted materials/)
})

test('playback keeps calibrated shading at reconnected corners without mutating the frame',()=>{
  const a=patch(),out=surfaceFlow(a),shade=flowShading({...a,...out})
  assert.equal(flowShading(a),undefined)
  for(const height of [.00012,-.00015]){
    const pose=a.originMesh.with(2,height)
    const calibrated=normals(pose,a.triangles),input=normals(pose,out.triangles)
    input[30]=.5
    const copy=input.slice()
    assert.notDeepEqual(input.slice(0,18),calibrated.slice(0,18))
    const result=shade(pose,input)
    assert.deepEqual(input,copy)
    assert.deepEqual(result.slice(0,18),calibrated.slice(0,18))
    assert.equal(result[30],.5)
  }
})

test('both OBJ polygon revisions import with the fitted UVs and no migration archive',async()=>{
  const body=patch()
  const bytes=Buffer.concat([body.indices,body.baseIndex,body.uv].map(a=>Buffer.from(a.buffer)))
  const prior=surfaceTemplate(nativeChart({...body,surfaceFlow:undefined,layoutBytes:bytes}),'head')
  const module=source=>'data:text/javascript,'+encodeURIComponent(source).replaceAll("'",'%27')
  const runtime=module(`
    import {triangulate} from '${new URL('../../src/character/surface.js',import.meta.url)}'
    ${patch}
    export function readComponent(){
      const b=patch()
      const layoutBytes=Buffer.concat([b.indices,b.baseIndex,b.uv].map(a=>Buffer.from(a.buffer)))
      return {...b,layoutBytes}
    }
  `)
  const hooks=registerHooks({load(url,ctx,next){
    if(!url.endsWith('/conform/apply.js?flow')&&!url.endsWith('/conform/topology.js?flow'))return next(url,ctx)
    const out=next(url,ctx)
    return {...out,source:String(out.source).replace('./topology.js','./topology.js?flow')
      .replace('import.meta.env?.HUMANOIT_PROFILE_ONLY','true')
      .replace('../character/components.js',module('export const nativeTemplates=true'))
      .replace('../character/direct.js',runtime)
      .replaceAll('../character/compatibility.js',module('throw Error("Unexpected archive request")'))}
  }})
  try{
    const {layout,templateOBJ}=await import('../../src/conform/topology.js?flow')
    const {preparePart}=await import('../../src/conform/apply.js?flow')
    const current=await layout('head')
    const points=body.base.slice(0,18).with(2,.2)
    assert.notEqual(templateOBJ(current,points),templateOBJ(prior,points))
    for(const sheet of [prior,current])for(const byUV of [true,false]){
      const input=readOBJ(templateOBJ(sheet,points))
      const fit=await preparePart({},input,'head',{byUV,units:'cm'})
      assert.deepEqual(fit.positions,points)
    }
    assert.equal(await layout('head'),current)
  }finally{hooks.deregister()}
})

// A planar strip wrapped into a ring admits a closed alternating cycle.
function annulus(n){
  const xy=[],faces=[]
  for(let ring=1;ring<=2;ring++)for(let i=0;i<n;i++){
    const a=2*Math.PI*i/n
    xy.push([ring*Math.cos(a),ring*Math.sin(a)])
  }
  for(let i=0;i<n;i++)faces.push(i,i+n,(i+1)%n+n,(i+1)%n)
  const quads=Uint32Array.from(faces),diagonal=new Uint8Array(n)
  const triangles=triangulate(quads,diagonal),originMesh=Float32Array.from(xy.flatMap(([x,y])=>[.01*x,.01*y,0]))
  return {surfaceFlow:2,surfaceFit:true,vertexCount:2*n,headEnd:6*n,quads,diagonal,triangles,originMesh,
    base:originMesh.map(x=>x*100),indices:triangles.slice(),baseIndex:Uint32Array.from(xy,(_,i)=>i),
    uv:Float32Array.from(xy.flatMap(([x,y])=>[.25+x*.05,.5+y*.1]))}
}

function faces(ids,stride){
  const out=[]
  for(let i=0;i<ids.length;i+=stride){
    const face=Array.from(ids.slice(i,i+stride))
    const start=face.indexOf(Math.min(...face))
    out.push(face.slice(start).concat(face.slice(0,start)).join('/'))
  }
  return out.sort()
}

test('a closed walk changes every quad in a ring without flipping any triangle or UV orientation',()=>{
  const input=annulus(16),prior=structuredClone(input)
  const out=surfaceFlow(input)
  assert.deepEqual(input,prior)
  assert.deepEqual(surfaceFlow(input),out)
  assert.equal(out.edgeRotations.length,0)
  const old=new Set(faces(input.quads,4)),fresh=faces(out.quads,4)
  assert.equal(fresh.length,old.size)
  assert.ok(fresh.every(f=>!old.has(f)))
  assert.deepEqual(faces(out.triangles,3),faces(input.triangles,3))
  assert.deepEqual(faces(out.indices,3),faces(input.indices,3))
  assert.deepEqual(triangulate(out.quads,out.diagonal),out.triangles)
  assert.deepEqual(out.indices.map(i=>input.baseIndex[i]),out.triangles)
})

test('regrouped corners keep calibrated normals on a moving, nonplanar surface',()=>{
  const a=annulus(16),out=surfaceFlow(a),shade=flowShading({...a,...out})
  for(const frame of [0,1,2]){
    const pose=a.originMesh.map((v,i)=>i%3===2?.001*Math.sin(frame+i):v)
    const input=normals(pose,out.triangles),copy=input.slice()
    assert.deepEqual(shade(pose,input),normals(pose,a.triangles))
    assert.deepEqual(input,copy)
  }
})

test('a chart seam, mouth lining or tile boundary breaks the entire alternating walk',()=>{
  for(const change of [
    a=>a.headEnd=6,
    a=>a.liningFaces=Uint32Array.of(0),
    a=>{
      a.indices[0]=a.indices[3]=a.vertexCount
      a.baseIndex=Uint32Array.of(...a.baseIndex,0)
      a.uv=Float32Array.of(...a.uv,...a.uv.slice(0,2))
    }
  ]){
    const a=annulus(16)
    change(a)
    const out=surfaceFlow(a)
    assert.deepEqual(out.quads,a.quads)
    assert.deepEqual(out.triangles,a.triangles)
    assert.deepEqual(out.indices,a.indices)
  }
})

test('fitted rotations expose lost and gained edges and retain all addressed support triangles',()=>{
  const a=patch()
  a.surfaceFlow=2
  a.quads=Uint32Array.of(0,1,3,4)
  a.diagonal=Uint8Array.of(0)
  a.triangles=triangulate(a.quads,a.diagonal)
  a.indices=a.triangles.slice()
  a.headEnd=6
  a.liningFaces=[]
  const out=surfaceFlow(a)
  assert.deepEqual([...out.edgeRotations],[0,3,1,4])
  assert.deepEqual([...out.triangles],[0,1,4,1,3,4])
  const anchor=[0,1,3,.5,.25,.25]
  for(const support of [
    {keypoints:[{anchor}]},
    {contours:[{anchors:[anchor]}]},
    {surface:[[anchor]]},
    {scanSupports:{customKeypoints:[{index:0,anchor:[1,3]}]}},
    {scanSupports:{customFaceLandmarks:[{index:0,anchor:[1,3]}]}},
    {scanSupports:{customFaceCurves:[{indices:[0,1,3],loop:true}]}}
  ]){
    const protectedMesh=surfaceFlow({...a,...support})
    assert.deepEqual(protectedMesh.triangles,a.triangles)
    assert.equal(protectedMesh.edgeRotations.length,0)
  }
  assert.deepEqual(surfaceFlow({...a,surfaceFlow:1}).triangles,out.triangles)
})

test('a small geometric tie can improve UV interpolation without moving the material chart',()=>{
  const originMesh=Float32Array.of(0,0,0,.001,0,0,.001,.001,0,0,.001,0)
  const quads=Uint32Array.of(0,1,2,3),diagonal=Uint8Array.of(0),triangles=triangulate(quads,diagonal)
  // A 1 mm square mapped to a parallelogram. Both geometric diagonals
  // have the same length, but the shorter UV diagonal gives better angles.
  const a={originMesh,quads,diagonal,triangles,vertexCount:4,headEnd:6,surfaceFlow:2,surfaceFit:true,
    base:originMesh.map(x=>100*x),indices:triangles.slice(),baseIndex:quads.slice(),
    uv:Float32Array.of(.25,.5,.26,.5,.2625,.52,.2525,.52)}
  const out=surfaceFlow(a)
  assert.deepEqual([...out.edgeRotations],[0,2,1,3])
  assert.deepEqual(out.indices,out.triangles)
  assert.deepEqual(surfaceFlow({...a,surfaceFlow:1}).triangles,triangles)
  for(const change of [
    {uv:a.uv.with(4,.263)},
    {originMesh:a.originMesh.with(2,.00007)},
    {base:a.base.with(2,.007)},
    {liningFaces:[1]}
  ])assert.deepEqual(surfaceFlow({...a,...change}).triangles,triangles)
})
