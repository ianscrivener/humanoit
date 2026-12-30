import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3,Mesh,MeshBasicMaterial,DoubleSide,Raycaster} from 'three'
import {registerPaintedNailAxis,paintedNailOutline} from '../../src/extremities/finger-nail-fit.js'
import {fingerPlate} from '../../src/extremities/finger-nail-plate.js'
import {controlsFor} from '../../src/extremities/controls.js'

function fixture(shift,slope=0){
  const points=[],mask=[],faces=[]
  const N=33,M=25
  for(let j=0;j<M;j++)for(let i=0;i<N;i++){
    const x=.5*(i-(N-1)/2),y=.5*j,z=.2*x*x/16
    points.push(x*.001,y*.001,z*.001)
    mask.push(Math.max(0,Math.min(1,1.5-((x-shift-slope*y)/3)**2-((y-6)/5.2)**4)))
    if(i&&j){const k=j*N+i;faces.push(k-N-1,k-N,k,k-N-1,k,k-1)}
  }
  const frame={origin:new Vector3(),x:new Vector3(1,0,0),y:new Vector3(0,1,0),z:new Vector3(0,0,1)}
  return {points,mask,faces,frame}
}
function register(shift,slope=0,radius=4){const f=fixture(shift,slope),axis={offset:0,angle:Math.atan(slope)};return {axis,fit:registerPaintedNailAxis(f.faces,f.points,f.mask,f.frame,axis,radius)}}
test('actual painted nail contour centers a plate without altering the pad direction',()=>{
  for(const delta of [-2.2,2.2]){
    const {axis,fit}=register(delta,.08)
    assert.ok(Math.abs(fit.offset-delta)<.07,`expected ${delta}, got ${fit.offset}`)
    assert.equal(fit.angle,axis.angle)
  }
})
test('centered or insufficient masks keep existing fitting, outliers stay regional',()=>{
  const {axis,fit}=register(.08)
  assert.equal(fit,axis)
  const f=fixture(2.2)
  assert.equal(registerPaintedNailAxis([],f.points,f.mask,f.frame,axis,4),axis)
  const bounded=register(4,0,2.5).fit
  assert.ok(Math.abs(bounded.offset)<=.65*2.5)
})

test('opt-in asymmetric contour covers actual sidewall/root and keeps the .8 mm free edge',()=>{
  const f=fixture(1.2,.05),axis={offset:1.2,angle:Math.atan(.05)}
  const contour=paintedNailOutline(f.faces,f.points,f.mask,f.frame,axis.angle,axis.offset,4)
  assert.ok(contour)
  const tip=contour.hi+.5,radius=4,surface=(x,y)=>y>tip?-Infinity:-.05*x*x
  const bed={surface,local:(x,y)=>[x,y],tip,radius,contour}
  const controls=controlsFor({fingerPlates:100,fingerPlateContourFit:100,fingerPlateEdge:.8},'left','fingerPlates')
  const {geo}=fingerPlate({id:'thumb',sign:1},bed,controls)
  const mesh=new Mesh(geo,new MeshBasicMaterial({side:DoubleSide}));mesh.updateMatrixWorld(true)
  const sample=(x,y)=>new Raycaster(new Vector3(.001*x,.001*y,.04),new Vector3(0,0,-1)).intersectObject(mesh,false)
  for(const t of [.08,.2,.35,.5,.65,.8,.9]){
    const y=contour.lo+(contour.hi-contour.lo)*t,[left,right]=contour.section(y)
    for(const x of [left+.1,(left+right)*.5,right-.1])assert.ok(sample(x,y).length>0,`uncovered contour at ${x}, ${y}`)
  }
  const p=geo.attributes.position;let max=-Infinity,min=Infinity
  for(let i=0;i<p.count;i++){max=Math.max(max,p.getY(i)*1000);min=Math.min(min,p.getY(i)*1000)}
  assert.ok(Math.abs(max-tip-.8)<.02)
  assert.ok(min>=contour.lo-.25&&min<=contour.lo+.02)
  geo.dispose();mesh.material.dispose()
})

test('fitted thumbnail rounds a jagged asymmetric side without an internal tissue seam',()=>{
  const contour={lo:1,hi:10,section(y){
    const t=(y-1)/9,width=3.5*Math.sqrt(Math.max(0,1-(2*t-1)**4))
    return [-width+.22*Math.sin(y*5),width+.3*Math.sin(y*4)]
  }}
  const surface=(x,y)=>y>11?-Infinity:-.075*x*x+.08*Math.sin(8*x+2*y)
  const bed={surface,local:(x,y)=>[x,y],tip:11,radius:4,contour}
  const c=controlsFor({fingerPlates:100,fingerPlateContourFit:100,fingerPlateEdge:.8},'left','fingerPlates')
  const {geo}=fingerPlate({id:'thumb',sign:1},bed,c)
  const mesh=new Mesh(geo,new MeshBasicMaterial({side:DoubleSide}));mesh.updateMatrixWorld(true)
  const count=geo.groups[0].count
  for(const y of [2,3,4,5,6,7,8])for(const x of [-2,-1,0,1,2]){
    const hit=new Raycaster(new Vector3(.001*x,.001*y,.04),new Vector3(0,0,-1)).intersectObject(mesh,false)[0]
    assert.ok(hit&&hit.faceIndex*3<count,'interior of thumbnail must remain enamel')
  }
  assert.ok(geo.attributes.normal.array.every(Number.isFinite))
  geo.dispose();mesh.material.dispose()
})
