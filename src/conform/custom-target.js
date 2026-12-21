import {approximateHead,selectSection} from './head-target.js'
import {Matrix4,Vector3,Quaternion} from 'three'
import {alignCustom} from './custom/index.js'
import {extent,inferUp} from './import-axis.js'
import {units} from './apply.js'
import {rigFromFile} from './body.js'
import {reduceScan} from './scan.js'

export {extent}
export const registrationDefaults=()=>({
  variant:'combined',aligned:false,up:'auto',units:'auto',turn:'0',height:0,offset:[0,0,0],flipWinding:false
})
function transform(input,matrix){
  const out=new Float32Array(input.length),v=new Vector3()
  for(let i=0;i<input.length;i+=3)v.fromArray(input,i).applyMatrix4(matrix).toArray(out,i)
  return out
}
export {movePins} from './scan-constraints.js'
export function buildTarget(b,mesh,head,options){
  const {variant,turn,offset,height}=options
  const box=extent(mesh.positions)
  const up=options.up==='auto'?(mesh.format==='OBJ'?inferUp(box,variant):'y'):options.up
  const unit=units(mesh,variant,options.units)
  const angle={y:0,z:-Math.PI/2,negative:Math.PI}[up]
  const frame=new Matrix4().makeRotationY(Number(turn)*Math.PI/180).multiply(new Matrix4().makeRotationX(angle))
  const axis=up==='z'?2:1
  let min=box.lo[axis]*unit,max=box.hi[axis]*unit
  const hu=head?.format==='OBJ'&&mesh.format==='OBJ'?unit:head?units(head,'head',options.units):1
  if(head){
    const top=extent(head.positions)
    min=Math.min(min,top.lo[axis]*hu);max=Math.max(max,top.hi[axis]*hu)
  }
  const nativeHeight=max-min,scale=height?height/nativeHeight:1
  const cm=nativeHeight*scale
  const face=variant==='head'
  if(face&&!(nativeHeight>0&&Number.isFinite(cm)&&cm>=5&&cm<=140))
    throw Error('Check the units. The head should be 5–140 cm high.')
  if(!face&&!(nativeHeight>0&&Number.isFinite(cm)&&cm>=30&&cm<=380))
    throw Error('Check the up axis, units and height. The fitted surface should be 30–380 cm tall.')
  const matrix=factor=>frame.clone().multiply(new Matrix4().makeScale(factor*scale,factor*scale,factor*scale)).setPosition(...offset)
  const m=matrix(unit)
  const positionsCm=transform(mesh.positions,m)
  const extra=head?{positionsCm:transform(head.positions,matrix(hu)),triangles:head.triangles}:null
  const spans=extent(positionsCm).span
  if(spans.some(x=>x<.01||x>600))throw Error('The input surface is flat or has extreme proportions. Check the units and orientation.')
  const alignment=face?approximateHead(b,positionsCm,extent,options.aligned):alignCustom(b,positionsCm,{variant,head:extra})
  const rig=rigFromFile(b,mesh)
  if(rig){
    const rotation=new Quaternion().setFromRotationMatrix(frame),q=new Quaternion()
    for(let k=0;k<rig.rotations.length;k+=4)q.fromArray(rig.rotations,k).premultiply(rotation).normalize().toArray(rig.rotations,k)
  }
  return {variant,positionsCm,triangles:mesh.triangles,head:extra,alignment,matrix:m,up,unit,objUnit:mesh.format==='OBJ'?unit:hu,spans,cm,nativeHeight,
    jointRotations:rig?.rotations,flipWinding:options.flipWinding}
}
export async function demoScan(b,variant='combined'){
  // Intentionally change the proportions and polygon layout. This is a
  // generated teaching example without file IO, textures or external data.
  const p=b.base.slice(),weight=(d,s)=>Math.exp(-d*d/(s*s))
  for(let i=0;i<p.length;i+=3){
    const x=p[i],y=p[i+1],z=p[i+2]
    const chest=weight(y-121,26)*weight(x,27),forearm=weight(Math.abs(x)-52,20)*weight(y-94,21)
    p[i]=3+.95*(x*(1+.12*chest)+3*Math.sign(x)*forearm)
    p[i+1]=.95*(y+weight(y-82,26)*2.5-forearm*2.4)-2
    p[i+2]=.95*(z+1.2*weight(y-48,19)+.08*z*chest-2.7*forearm)
  }
  if(variant==='head'){
    const points=p.subarray(0,24049*3)
    for(let j=0;j<points.length;j+=3){
      const x=points[j],y=points[j+1],z=points[j+2]
      points[j+2]+=weight(x-3,2)*weight(y-147.5,3)*weight(z-14,3)*.55
    }
    const data=await reduceScan(points,selectSection(b.triangles,true),14800)
    return {...data,name:'Head sample',format:'OBJ',known:points}
  }
  const data=await reduceScan(p,new Uint32Array(b.triangles),23000)
  return {...data,name:'Studio sample',format:'OBJ'}
}
export function deltaPreview(fit,weight=1,neutral=false){
  const start=neutral?fit.restPositionsCm:fit.reconstructedPositionsCm
  if(weight===1)return start
  if(!neutral)return start.map((v,i)=>fit.fittedPositionsCm[i]+(v-fit.fittedPositionsCm[i])*weight)
  return start.map((v,i)=>v-(1-weight)*fit.scale*fit.vertexDeltasCm[i])
}
export {readPins} from './scan-pins.js'
