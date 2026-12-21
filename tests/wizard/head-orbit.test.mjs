import test from 'node:test'
import assert from 'node:assert/strict'
import {SphereGeometry} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {anchors,headOffset,inHeadFrame} from '../../src/precision/solve/surface.js'
import {headOrbit} from '../../src/precision/solve/head-orbit.js'
import {commands} from '../../src/automation/headfit-protocol.js'

function fixture(){
  const g=new SphereGeometry(1,48,32).scale(70,110,90).translate(0,-5,-45)
  const scan=new MeshBVH(g),data={triangles:g.index.array}
  const p=g.attributes.position.array.map((v,i)=>(v+[0,1602,55][i%3])/1000)
  return {data,scan,p}
}

test('locked head frame detects signed rear bulge, section shifts and bidirectional regressions',()=>{
  const {data,scan,p}=fixture()
  const bulge=p.slice()
  for(let i=2;i<p.length;i+=3)if(p[i]<-.05)bulge[i]-=.012
  const {orbit,tiles}=headOrbit(data,scan,bulge,p)
  const {before,after,angles}=orbit
  assert.equal(before.measured,42)
  assert.ok(before.iou>.999)
  assert.equal(before.toScan.All.p90Mm,0)
  assert.equal(before.fromScan.All.p90Mm,0)
  assert.equal(after.measured,42)
  assert.ok(after.iou<before.iou)
  for(const direction of ['toScan','fromScan']){
    assert.ok(after[direction].Back.p90Mm>10)
    assert.ok(orbit.regressions.some(r=>r.direction===direction&&r.region==='Back'))
  }
  assert.equal(after.sections.find(r=>r.y===0).delta.minZ,-12)
  assert.equal(angles[9].peak.mm,12)
  assert.ok(angles[9].peak.x>240)
  assert.ok(angles[18].depthMm>1)
  assert.ok(angles[18].normalDeg>0)
  assert.ok(after.curvaturePerMm>before.curvaturePerMm)
  assert.equal(angles.filter(a=>a.tilt).length,6)
  assert.equal(tiles.length,42)
  const center=4*(160*320+160)
  assert.ok(tiles[18][center]>tiles[18][center+2])
  assert.equal(tiles[18][center+3],255)
  commands.humanoit_verify_head.outputSchema.parse({orbit,alignmentRmsMm:.25,image:{mimeType:'image/png',data:'AA=='}})
})

test('clipped live head is excluded from rollups and missing cross sections stay null',()=>{
  const {data,scan,p}=fixture()
  const shifted=p.map((v,i)=>i%3===1?v+.32:v)
  const {orbit}=headOrbit(data,scan,shifted)
  assert.equal(orbit.before,null)
  assert.equal(orbit.after.measured,0)
  assert.equal(orbit.after.worst,null)
  assert.equal(orbit.after.iou,null)
  assert.ok(orbit.after.sections.every(s=>s.delta===null))
  assert.equal(orbit.angles[0].clipped,true)
  assert.equal(orbit.angles[0].depthMm,null)
})

test('a local depression inside an unchanged frontal outline is visible in depth and curvature',()=>{
  const {data,scan,p}=fixture(),dent=p.slice()
  for(let i=2;i<p.length;i+=3)if(p[i]>0){
    const r=Math.hypot(p[i-2],p[i-1]-1.597)
    dent[i]-=.008*Math.max(0,1-r/.024)
  }
  const {orbit,tiles}=headOrbit(data,scan,dent,p)
  const front=orbit.angles[0],center=4*(160*320+160)
  assert.equal(front.iou,1)
  assert.equal(front.edgeMm,0)
  assert.ok(front.depthMm>0&&front.normalDeg>0&&front.curvaturePerMm>0)
  assert.ok(tiles[0][center+2]>tiles[0][center])
  assert.ok(orbit.after.sections.find(row=>row.y===0).delta.maxZ<0)
})

test('a tall wearer shares one head frame across all candidates without fitting away changes',()=>{
  const {data,scan,p}=fixture()
  const rest=new Float32Array(3*5000),template=rest.slice()
  for(const [i] of anchors.slice(0,4))rest.set([.005,.086,.004],i*3)
  const offset=headOffset(rest,template)
  const tall=p.map((value,i)=>value+offset[i%3])
  const before=tall.slice()
  const aligned=inHeadFrame(tall,offset)
  assert.deepEqual(tall,before)
  assert.equal(inHeadFrame(p,headOffset(template,template)),p)
  const shifted=tall.map((value,i)=>i%3===0?value+.008:value)
  const {orbit}=headOrbit(data,scan,inHeadFrame(shifted,offset),aligned)
  assert.equal(orbit.before.measured,42)
  assert.ok(orbit.before.iou>.999)
  assert.equal(orbit.after.measured,42)
  assert.ok(orbit.after.iou<orbit.before.iou)
  assert.equal(orbit.after.sections.find(row=>row.y===0).delta.minX,8)
})

test('the upper oblique view retains the back of a wide neck at the cut plane',()=>{
  const g=new SphereGeometry(1,24,20).scale(7,6,8).translate(76,-133,-98)
  const scan=new MeshBVH(g),data={triangles:g.index.array}
  const p=g.attributes.position.array.map((v,i)=>(v+[0,1602,55][i%3])/1000)
  const {orbit}=headOrbit(data,scan,p)
  const row=orbit.angles.find(a=>a.yaw===120&&a.tilt===40)
  assert.equal(row.clipped,false)
  assert.ok(row.iou>.99)
  assert.equal(orbit.after.toScan.Nape.p90Mm,0)
})
