import {test} from 'node:test'
import assert from 'node:assert/strict'
import {OrthographicCamera,SphereGeometry,Vector3} from 'three'
import {fitCamera} from '../../scripts/fit/render-lab/camera-fit.mjs'
import {rasterize} from '../../scripts/fit/skin-transfer/projection.mjs'

const size={width:432,height:432}
function synthetic(view='side',shift=5,full=false){
  const geo=new SphereGeometry(1,64,48),index=Uint32Array.from(geo.index.array)
  const p=geo.attributes.position.array,positions=new Float32Array(full?24049*3:p.length)
  for(let i=0;i<p.length;i+=3){
    const x=p[i],y=p[i+1],z=p[i+2]
    positions[i]=.079*x*(1+.13*y+.05*z)
    positions[i+1]=.116*y
    positions[i+2]=.087*z+(z>0?.024*Math.exp(-70*(y+.04)**2)+.005*Math.cos(18*y):0)
  }
  if(full){
    // Extra test points behind the visible surface. They carry the semantic
    // vertex numbers used for the landmark/contour distinction.
    for(const [id,y] of [[3896,.02],[17148,-.01],[12071,-.054],[16958,-.078],[11424,-.02]])
      positions.set([0,y,.012],3*id)
  }
  const mesh={positions,index}
  const camera=new OrthographicCamera(-.19,.19,.19,-.19,.01,10)
  camera.position.set(...(view==='side'?[4,0,0]:[0,0,4]))
  camera.lookAt(0,0,0);camera.updateMatrixWorld()
  const target=camera.clone()
  target.translateX(-shift*.001);target.updateMatrixWorld()
  function photo(c){
    const {triangle}=rasterize(mesh,c,size.width,size.height)
    const data=new Uint8ClampedArray(triangle.length*4)
    for(let i=0;i<triangle.length;i++)if(triangle[i]>=0)data.set([127,169,215,255],4*i)
    return {...size,data}
  }
  const reference=photo(target)
  const alignment={reference,rect:[0,0,1,1],info:{marks:[[.5,.1,.8],[.5,.1,.8]],matches:[],uncertain:[],accepted:false}}
  return {opts:{camera,mesh,view,reference,alignment,size},target,photo}
}

for(const view of ['front','side'])test(view+' camera is fitted independently of the reserved jaw and source frame',()=>{
  const {opts,photo}=synthetic(view)
  const before=opts.mesh.positions.slice(),prior=opts.camera.toJSON(),old=structuredClone(opts.alignment.info)
  const result=fitCamera(opts)
  assert.ok(result.report.accepted,result.report.reason)
  assert.notEqual(result.camera,opts.camera)
  assert.equal(result.camera.zoom,1)
  assert.equal(result.alignment.info.marks,opts.alignment.info.marks)
  assert.equal(result.alignment.info.accepted,false,'silhouette alone cannot validate colour transfer')
  assert.ok(result.report.after.chin.count>=12)
  assert.ok(result.report.after.chin.p75Mm<1.5)
  assert.ok(result.report.after.training.medianMm<result.report.before.training.medianMm)
  const mismatch=cam=>photo(cam).data.reduce((sum,v,i)=>sum+(v!==opts.reference.data[i]),0)
  assert.ok(mismatch(result.camera)<.4*mismatch(opts.camera))
  assert.equal(result.risk.length,size.width*size.height)
  assert.deepEqual(opts.mesh.positions,before)
  assert.deepEqual(opts.camera.toJSON(),prior)
  assert.deepEqual(opts.alignment.info,old)
})

test('a moving upper contour cannot explain a stationary held-out lower face',()=>{
  const {opts,photo}=synthetic('side',7,true)
  const original=photo(opts.camera)
  const k=4*size.width*Math.round(size.height*(.5+36/380))
  opts.reference.data.set(original.data.subarray(k),k)
  const result=fitCamera(opts)
  assert.equal(result.camera,opts.camera)
  assert.equal(result.alignment,opts.alignment)
  assert.equal(result.report.accepted,false)
  assert.match(result.report.reason,/Held-out chin/)
  assert.ok(result.report.after.training.medianMm<result.report.before.training.medianMm)
  assert.ok(result.report.after.chin.p75Mm>result.report.before.chin.p75Mm)
})

test('hidden profile points keep raw errors, apparent contours and explicit risk apart',()=>{
  const {opts,target}=synthetic('side',5,true)
  const manual=[16958,3896,11424].map(vertex=>{
    const p=new Vector3().fromArray(opts.mesh.positions,3*vertex).project(target)
    const y=Math.round((1-p.y)*size.height/2-.5)
    let x=0
    while(x<size.width&&!opts.reference.data[4*(y*size.width+x)+3])x++
    return {vertex,x,y}
  })
  const result=fitCamera({...opts,manual})
  const [tip,eye,wing]=result.report.after.landmarks.matches
  assert.ok(tip.hiddenMm>20&&tip.occluded)
  assert.equal(tip.role,'contour')
  assert.ok(tip.contourMm<2&&tip.vertexMm>20)
  assert.ok(eye.occluded&&eye.role==='occluded')
  assert.ok(wing.occluded)
  assert.equal(result.alignment.info.accepted,false)
  for(const {x,y} of manual)assert.equal(result.risk[y*size.width+x],1)
  assert.ok(result.risk.includes(0))
})

test('missing contours preserve a valid control, cancel promptly and reject invalid data',()=>{
  const {opts}=synthetic()
  opts.reference.data.fill(0)
  opts.alignment.info.accepted=true
  const r=fitCamera(opts)
  assert.equal(r.camera,opts.camera)
  assert.equal(r.alignment,opts.alignment)
  assert.ok(!r.risk.includes(1))
  opts.alignment.info.accepted=false
  assert.ok(!fitCamera(opts).risk.includes(0))
  const bad={vertex:1,x:2,y:3}
  assert.throws(()=>fitCamera({...opts,manual:[bad,bad]}),/landmark/)
  assert.throws(()=>fitCamera({...opts,signal:AbortSignal.abort()}),{name:'AbortError'})
  assert.throws(()=>fitCamera({...opts,size:{width:1e6,height:1}}),/orthographic/)
})

test('unseen gradient checks validate an automatic camera only when the interior moves with the silhouette',()=>{
  const {opts}=synthetic('front')
  const width=384,height=432,delta=5
  const {camera,mesh,alignment}=opts
  camera.right=.19*width/height
  camera.left=-camera.right
  camera.updateProjectionMatrix()
  const target=camera.clone()
  target.translateX(-delta*.38/height)
  const color=(c,offset)=>{
    const {triangle}=rasterize(mesh,c,width,height)
    const data=new Uint8ClampedArray(triangle.length*4)
    for(let i=0;i<triangle.length;i++)if(triangle[i]>=0){
      const n=55+(Math.imul((i-offset)^12345,2654435761)>>>24)%180
      data.set([n,130,90,255],4*i)
    }
    return {width,height,data}
  }
  alignment.info.matches=[15,21,27,33].flatMap(j=>[12,19].map(i=>{
    const vertex=j*65+i,p=new Vector3().fromArray(mesh.positions,3*vertex).project(camera)
    return {vertex,x:(1+p.x)*.5,y:(1-p.y)*.5,errorMm:0}
  }))
  const control=color(camera,0)
  const move=offset=>fitCamera({...opts,reference:color(target,offset),control,alignment,size:{width,height}})
  const correct=move(delta),wrong=move(0)
  assert.ok(correct.report.accepted,correct.report.reason)
  assert.ok(correct.report.after.landmarks.heldOut.count>=5)
  assert.ok(correct.alignment.info.accepted)
  assert.equal(wrong.report.accepted,false)
  assert.match(wrong.report.reason,/landmarks/)
  assert.deepEqual(correct.report.proposal,wrong.report.proposal,'held-out gradients cannot steer the solver')
})

test('3D camera pose is recovered from a nonplanar face and predicts held-out surface rays',()=>{
  const {opts,photo}=synthetic('front')
  const target=opts.camera.clone()
  target.rotateY(.09)
  target.rotateZ(-.04)
  target.position.set(0,0,4).applyQuaternion(target.quaternion)
  target.translateX(-.002)
  target.translateY(.001)
  target.updateMatrixWorld()
  opts.reference=photo(target)
  opts.alignment.reference=opts.reference
  const at=(vertex,camera)=>new Vector3().fromArray(opts.mesh.positions,3*vertex).project(camera)
  const manual=[15,21,27,33].flatMap(row=>[7,16,24].map(column=>{
    const vertex=row*65+column,p=at(vertex,target)
    return {vertex,x:(p.x+1)*216-.5,y:(1-p.y)*216-.5}
  }))
  const {camera,report,alignment}=fitCamera({...opts,manual})
  assert.ok(report.accepted,report.reason)
  assert.ok(alignment.info.accepted)
  assert.ok(Math.abs(report.proposal.yawDeg)>4)
  assert.ok(report.before.landmarks.heldOut.p75Mm>5)
  assert.ok(report.after.landmarks.heldOut.p75Mm<.25)
  assert.ok(camera.quaternion.angleTo(target.quaternion)<.01)
  for(const {vertex,x,y} of manual){
    const p=at(vertex,camera)
    assert.ok(Math.hypot(x-((p.x+1)*216-.5),y-((1-p.y)*216-.5))<.35)
  }
})

test('a large mismatch cannot escape the bounded adjustment',()=>{
  const {opts}=synthetic('front',34)
  const {report,camera}=fitCamera(opts)
  assert.equal(camera,opts.camera)
  assert.equal(report.accepted,false)
  const {rollDeg,yawDeg,tiltDeg,scale,dxMm,dyMm}=report.proposal
  assert.ok(Math.abs(rollDeg)<=7&&Math.abs(yawDeg)<=9&&Math.abs(tiltDeg)<=3)
  assert.ok(scale>=.95&&scale<=1.05&&Math.max(Math.abs(dxMm),Math.abs(dyMm))<=8)
})
