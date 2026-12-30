import test from 'node:test'
import assert from 'node:assert/strict'
import {installScanLocations} from '../../scripts/character-runtime/scan-locations.mjs'
import {fitAnchors,fitScanCurves,fittedStations} from '../../src/character/scan-geometry.js'
import {scanFrame,scanLocations,scanMeasurements,scanSurface} from '../../src/character/scan-locations.js'
import {measurementKeypoints} from '../../src/character/measurement-plan.js'
import {triangulate} from '../../src/character/surface.js'

// A split cylinder has two open arcs with the same ends, a full loop,
// and a straight row. Alternate diagonals so a triangle walk would fail.
function cylinder(n=12){
  const p=[],quads=[],id=(i,j)=>i*n+(j+n)%n
  for(let i=0;i<9;i++)for(let j=0;j<n;j++){
    const t=2*Math.PI*j/n
    p.push(.06*Math.cos(t),.03*i,.05*Math.sin(t))
    if(i<8)quads.push(id(i,j),id(i,j+1),id(i+1,j+1),id(i+1,j))
  }
  const triangles=triangulate(quads,Uint8Array.from({length:quads.length/4},(_,i)=>i%2))
  return {body:{triangles,vertexCount:p.length/3,originMesh:Float32Array.from(p)},headCount:6*n,id}
}

function fixture(){
  const {body,headCount,id}=cylinder()
  const customKeypoints=fitAnchors(body,headCount,[
    {name:'Top',label:'Top',index:id(2,0),region:'head'},
    {name:'Bottom',label:'Bottom',index:id(7,4),region:'body'}
  ]).marks
  const customFaceLandmarks=fitAnchors(body,headCount,[
    {name:'Visible',label:'Visible',index:id(2,0)},
    {name:'Occluded',label:'Occluded',index:id(4,6)}
  ]).marks
  const path=(name,n,f,loop=false)=>({name,indices:Array.from({length:n},(_,i)=>f(i)),loop})
  const customFaceCurves=[
    path('front',7,j=>id(1,j)),path('back',7,j=>id(1,-j)),
    path('rim',13,j=>id(2,j),true),path('vertical',4,i=>id(i+1,3))
  ]
  fitScanCurves(body,customFaceCurves,headCount)
  const station=fittedStations(body,new Set(customKeypoints.map(p=>p.index)))
  const scan={anchorFit:1,faceVertexCount:headCount,customKeypoints,customFaceLandmarks,customFaceCurves}
  const shape={headCount,surfaceFlow:2,measurementFit:1,landmarkFit:customKeypoints.map(p=>station(p.index))}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify({scan,body:shape}))]])
  return {assets,body,scan,shape}
}

const read=({assets})=>JSON.parse(assets.get('model.json'))
function prepare(){
  const model=fixture()
  const stats=installScanLocations(model)
  assert.deepEqual(stats,{body:2,face:2,contours:4,knots:31})
  return {...model,prepared:read(model)}
}

test('the survey replaces pin and contour tables and recovers the same scan and tape supports',()=>{
  const {scan,shape,body,prepared,assets}=prepare()
  const json=assets.get('model.json').toString()
  assert.doesNotMatch(json,/"(?:customKeypoints|customFaceLandmarks|customFaceCurves|landmarkFit|anchor|index|indices|arc|loop)":/)
  const live=scanLocations(prepared.scan,body)
  assert.deepEqual(live.customFaceCurves,scan.customFaceCurves)
  assert.deepEqual(live.customKeypoints,scan.customKeypoints)
  assert.deepEqual(live.customFaceLandmarks,scan.customFaceLandmarks)
  const result=scanMeasurements(prepared.body,live,body)
  assert.deepEqual(measurementKeypoints(live,result,body),measurementKeypoints(scan,shape,body))
  assert.deepEqual(result,shape)
  assert.deepEqual(read({assets}),prepared)
  assert.throws(()=>installScanLocations({assets,body}),/Expected fitted/)
})

test('measurements survive translation, scaling and arbitrary renumbering within the two regions',()=>{
  const {prepared,body,scan}=prepare()
  const {vertexCount:n,originMesh:p}=body,h=scan.faceVertexCount
  const reorder=i=>i<h?(i*5+7)%h:h+(i*5+7)%(n-h)
  const originMesh=new Float64Array(p.length)
  for(let i=0;i<n;i++)for(let d=0;d<3;d++)originMesh[3*reorder(i)+d]=1.3*p[3*i+d]+d-1
  const surface={...body,originMesh,triangles:body.triangles.map(reorder)}
  const live=scanLocations(prepared.scan,surface)
  for(const field of ['customKeypoints','customFaceLandmarks']){
    assert.deepEqual(live[field].map(p=>p.index),scan[field].map(p=>reorder(p.index)))
  }
  for(const [i,path] of live.customFaceCurves.entries())
    assert.deepEqual(path.indices,scan.customFaceCurves[i].indices.map(reorder))
  assert.equal(measurementKeypoints(live,scanMeasurements(prepared.body,live,surface),surface).length,2)
})

test('quad traversal discovers additional samples on a denser surface without stored path lengths',()=>{
  const {prepared}=prepare()
  const {body,headCount,id}=cylinder(24)
  const live=scanLocations({...prepared.scan,faceVertexCount:headCount},body)
  const [front,back,rim,line]=live.customFaceCurves
  assert.deepEqual(front.indices,Array.from({length:13},(_,j)=>id(1,j)))
  assert.deepEqual(back.indices,Array.from({length:13},(_,j)=>id(1,-j)))
  assert.deepEqual(rim.indices,Array.from({length:25},(_,j)=>id(2,j)))
  assert.deepEqual(line.indices,[id(1,6),id(2,6),id(3,6),id(4,6)])
})

test('older cards pass through and conflicting or incomplete surveys fail before use',()=>{
  const {prepared,body,shape,scan}=prepare()
  assert.equal(scanLocations(scan,body),scan)
  assert.equal(scanMeasurements(shape,scan,body),shape)
  assert.equal(scanLocations(undefined,body),undefined)
  assert.throws(()=>scanLocations({...scan,...prepared.scan},body),/survey/)
  assert.throws(()=>scanMeasurements(shape,prepared.scan,body),/Conflicting/)
  function broken(mutate,exp){
    const card=structuredClone(prepared.scan)
    mutate(card.locations)
    assert.throws(()=>scanLocations(card,body),exp)
  }
  broken(x=>x.version=4,/survey/)
  broken(x=>x.guides[1].name=x.guides[0].name,/names/)
  broken(x=>x.face[1].target=x.face[0].target,/inventory/)
  broken(x=>x.body[0].target[0]=NaN,/measurement/)
  broken(x=>x.body[0].target=[0,0,0],/distant/)
  broken(x=>x.guides[0].heading=[0,0,0],/heading/)
  broken(x=>x.guides[1].end=x.guides[1].start,/Collapsed/)
  broken(x=>x.guides[1].end=x.guides[3].end,/Disconnected/)
  const frame=scanFrame([0,0,0, 1,1,1, 1,1,1],3)
  assert.throws(()=>frame.locate([1,1,1]),/Ambiguous/)
})

test('worker recovers welded corners from the material chart, including duplicate seam vertices',()=>{
  const vertices=8,quads=[0,1,2,3,4,7,6,5,0,4,5,1,1,5,6,2,2,6,7,3,3,7,4,0]
  const t=triangulate(quads,[0,1,0,1,0,1])
  const rows=vertices+2,layout=new Uint32Array(t.length+rows*3)
  layout.set(t)
  layout.set([0,1,2,3,4,5,6,7,0,4],t.length)
  layout[0]=8;layout[6]=9
  const p=Float32Array.from({length:vertices*3},(_,i)=>i/10)
  const spec={body:{vertexCount:vertices},geometry:{bind:['f4',0,p.length]}}
  const result=scanSurface(spec,p,layout)
  assert.deepEqual(result,{vertexCount:vertices,originMesh:p,triangles:t})
  assert.throws(()=>scanSurface(spec,p,layout.subarray(0,12)),/dimensions/)
  layout[0]=rows
  assert.throws(()=>scanSurface(spec,p,layout),/corner/)
  layout[0]=8;layout[t.length+8]=vertices
  assert.throws(()=>scanSurface(spec,p,layout),/corner/)
})

test('a five-edge junction can resolve either continuation from the measured end',()=>{
  const p=[0,0,0],quads=[]
  for(let ring=0;ring<2;ring++)for(let j=0;j<5;j++){
    const radius=ring?.03:.02,angle=(j+.5*ring)*2*Math.PI/5
    p.push(radius*Math.cos(angle),radius*Math.sin(angle),0)
  }
  for(let j=0;j<5;j++)quads.push(0,j+1,j+6,(j+1)%5+1)
  const body={vertexCount:p.length/3,originMesh:p,triangles:triangulate(quads)}
  const frame=scanFrame(p,body.vertexCount)
  const at=i=>frame.observe(p.slice(3*i,3*i+3))
  const pin={name:'hub',label:'Hub',target:at(0)}
  const guides=[3,4].map(i=>({name:'path'+i,start:at(1),end:at(i),heading:[-1,0,0]}))
  const scan={faceVertexCount:body.vertexCount,anchorFit:1,
    locations:{version:1,body:[{...pin,region:'head'}],face:[pin],guides}}
  const paths=scanLocations(scan,body).customFaceCurves
  assert.deepEqual(paths.map(p=>p.indices),[[1,0,3],[1,0,4]])
})

test('conversion stops before replacing the source if old supports cannot be reproduced',()=>{
  const model=fixture()
  const spec=read(model)
  spec.body.landmarkFit.reverse()
  const original=Buffer.from(JSON.stringify(spec))
  model.assets.set('model.json',original)
  assert.throws(()=>installScanLocations(model),/did not reproduce/)
  assert.equal(model.assets.get('model.json'),original)
})
