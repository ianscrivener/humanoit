import test from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry,BufferAttribute,BufferGeometry,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {bakeNormals} from '../../scripts/precision/normal-detail/atlas.mjs'
import {bakeDetail} from '../../scripts/precision/normal-detail/bake.mjs'

// A tessellated sloping sheet larger than the destination, so the middle
// texels see smooth scan skin rather than the protected scan cut.
function scan(a=.07,b=-.05,offsets=[0],{relief=()=>0,strand=false}={}){
  const p=[],t=[],width=41
  for(const z of offsets){
    for(let y=0;y<width;y++)for(let x=0;x<width;x++){
      const u=(x-20)/2,v=(y-20)/2,i=p.length/3
      p.push(u,v,a*u+b*v+z+relief(u,v))
      if(x&&y)t.push(i-width-1,i-width,i,i-width-1,i,i-1)
    }
  }
  if(strand){
    // One closed, submillimetre strand crossing the surface.
    const box=new BoxGeometry(.38,20,.24,1,40,1).translate(.3,0,.8)
    const start=p.length/3
    p.push(...box.attributes.position.array)
    for(const i of box.index.array)t.push(i+start)
  }
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(Float32Array.from(p),3))
  geometry.setIndex(t)
  return new MeshBVH(geometry)
}
const size=64,flat=[128,128,255,255]
const tile={
  index:Uint32Array.from([0,1,2,0,2,3]),weld:Uint32Array.from([0,1,2,3]),
  uv:Float32Array.from([.125,.125,.875,.125,.875,.875,.125,.875]),
  face:Uint8Array.from([1,1])
}
function bake(options={}){
  return bakeNormals({tile,mask:new Float32Array(4).fill(1),size,bvh:scan(),
    positions:Float32Array.from([-4,-4,0,4,-4,0,4,4,0,-4,4,0]),
    normals:Float32Array.from([0,0,1,0,0,1,0,0,1,0,0,1]),
    ...options})
}
const pixel=({pixels,report:{size}},x=32,y=32)=>Array.from(pixels.subarray(4*(size*y+x),4*(size*y+x+1)))
const encode=n=>[...n.clone().normalize().toArray().map(v=>Math.round(127.5*(v+1))),255]

test('flat scan stays neutral and a known slope resolves with correct native handedness',()=>{
  assert.deepEqual(pixel(bake({bvh:scan(0,0)})),flat)
  const expected=new Vector3(-.07,.05,1)
  for(const [u,v] of [[1,1],[-1,1],[1,-1],[-1,-1]]){
    const uv=tile.uv.map((q,i)=>(i%2?v:u)<0?1-q:q)
    const result=bake({tile:{...tile,uv}})
    assert.deepEqual(pixel(result),encode(new Vector3(expected.x*u,expected.y*v,1)))
    assert.equal(result.report.matched,48*48)
    assert.equal(result.report.coverage,1)
    assert.ok(result.report.meanAfterDeg<.01)
    assert.ok(result.report.meanEncodedDeg<.4)
  }
  const rotated=tile.uv.map((q,i)=>i%2?1-tile.uv[i-1]:tile.uv[i+1])
  assert.deepEqual(pixel(bake({tile:{...tile,uv:rotated}})),encode(new Vector3(.05,.07,1)))
})

test('smooth wearer shading is the reference, not a flat destination triangle',()=>{
  const n=new Vector3(-.07,.05,1).normalize().toArray()
  const result=bake({normals:Float32Array.from([...n,...n,...n,...n])})
  assert.deepEqual(pixel(result),flat)
  assert.ok(result.report.meanBeforeDeg<.05)
})

test('the atlas uses top-row positive V, feathered skin support, and dilation only outside occupied islands',()=>{
  const result=bake({mask:Float32Array.from([0,0,1,1]),padding:3})
  const top=pixel(result,32,8),bottom=pixel(result,32,55),middle=pixel(result)
  assert.ok(top[0]<middle[0]&&middle[0]<bottom[0])
  assert.deepEqual(pixel(result,32,5),top)
  assert.deepEqual(pixel(result,32,4),flat)
  const protectedFace=bake({regions:['Cheek',null],padding:6})
  assert.deepEqual(pixel(protectedFace,29,30),flat)
  assert.notDeepEqual(pixel(protectedFace,38,34),flat)
  assert.deepEqual(pixel(bake({strength:0})),flat)
  assert.deepEqual(pixel(bake({tile:{...tile,face:new Uint8Array(2)}})),flat)
})

test('secondary surfaces, wrong winding and out-of-range scans leave flat normals',()=>{
  for(const [bvh,reason] of [[scan(0,0,[-.5,.5]),'occluded'],[scan(0,0,[4]),'miss']]){
    const r=bake({bvh})
    assert.equal(r.report.matched,0)
    assert.equal(r.report.rejected[reason],48*48)
    assert.deepEqual(pixel(r),flat)
  }
  const reversed=scan()
  const indices=reversed.geometry.index.array
  for(let i=0;i<indices.length;i+=3)[indices[i],indices[i+1]]=[indices[i+1],indices[i]]
  const result=bake({bvh:reversed})
  assert.equal(result.report.matched,0)
  assert.equal(result.report.rejected.fold,48*48)
})

test('denoising keeps a smooth crease and reduces rapidly alternating facet noise',()=>{
  const relief=u=>-.36*Math.exp(-(u*u))
  const crease=bake({bvh:scan(0,0,[0],{relief})})
  assert.ok(pixel(crease,27)[0]>145&&pixel(crease,36)[0]<111)
  assert.ok(crease.report.meanEncodedDeg<.6)
  const noise=(u,v)=>.35*Math.sin(6*u+4*v)
  const {report}=bake({bvh:scan(.02,-.03,[0],{relief:noise})})
  assert.ok(report.meanBeforeDeg>5)
  assert.ok(report.meanTiltDeg<.3*report.meanBeforeDeg)
})

test('a thin strand is rejected and valid skin remains on each side',()=>{
  const r=bake({bvh:scan(.07,-.05,[0],{strand:true}),size:256})
  assert.ok(r.report.rejected.strand>0)
  assert.deepEqual(pixel(r,135,128),flat)
  assert.deepEqual(pixel(r,88,128),encode(new Vector3(-.07,.05,1)))
  assert.deepEqual(pixel(r,188,128),encode(new Vector3(-.07,.05,1)))
})

test('invalid inputs fail before a bake can overwrite a project',async()=>{
  for(const invalid of [{strength:-1},{reach:0},{padding:Infinity},{size:4097}])
    assert.throws(()=>bake(invalid),/Invalid/)
  await assert.rejects(bakeDetail(['project.humanoit','scan.glb','--out','test']),/registration/)
})
