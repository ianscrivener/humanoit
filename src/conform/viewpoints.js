import {scanPoint} from './custom/anchors.js'
import {Matrix4,OrthographicCamera,PerspectiveCamera,Vector3} from 'three'
import {packViews,cameraForScan,projectScanPoint} from './custom/camera.js'
import {customFaceLandmarks,customKeypoints} from './custom/presets.js'
import {pointLabel} from './head-target.js'

const matrix=a=>new Matrix4().fromArray(a)
const check=(ok,reason)=>{if(!ok)throw Error(reason)}
const faceByIndex=new Map(customFaceLandmarks.map(mark=>[mark.index,mark]))
const pointByIndex=new Map(customKeypoints.map(mark=>[mark.index,mark]))
export const cameraTypes={face:'Face',surface:'Surface',joint:'Joint'}
export const markType=p=>p.position?'face':p.isJoint?'joint':'surface'
export const viewMarks=v=>[...v.landmarks,...v.constraints]
export const viewCount=v=>v.landmarks.length+v.constraints.length
export const markKey=(type,index)=>type+'/'+index
export const markId=p=>markKey(markType(p),p.index)
export const indexedMarks=v=>new Map(viewMarks(v).map(m=>[markId(m),m]))
export function targetPixel(view,m){
  if(m.position)return m.position
  const [x,y]=m.screenPosition
  return [(x+1)*view.width/2,(1-y)*view.height/2]
}
export function placeMark(view,type,index,xy,options={}){
  const key=markKey(type,index),list=type==='face'?view.landmarks:view.constraints
  const i=list.findIndex(p=>markId(p)===key)
  if(!xy){if(i>=0)list.splice(i,1);return}
  const weight=options.weight??list[i]?.weight??1
  const next=type==='face'?
    {index,name:faceByIndex.get(index)?.name,position:[...xy],confidence:options.confidence??list[i]?.confidence??1,weight}:
    {index,screenPosition:[2*xy[0]/view.width-1,1-2*xy[1]/view.height],isJoint:type==='joint',weight}
  if(i>=0)list[i]=next
  else list.push(next)
}
const nameFace=m=>{
  const family=m.name.slice(3,-2),side=m.name.at(-1)
  if(m.name.startsWith('pt_browmiddle_'))return (side==='e'?'Brow tail':'Inner brow')+(m.name.at(-2)==='l'?' · Left':' · Right')
  if(m.name.startsWith('pt_frankfurt_'))return 'Frankfurt '+(m.name.at(-2)==='f'?'orbit':'ear')+(side==='r'?' · Left':' · Right')
  if(m.name.startsWith('pt_outer_eyelid_'))return (m.name.at(-2)===side?'Outer':'Inner')+' lid'+(m.name.at(-2)==='l'?' · Left':' · Right')
  const map={lip_lower_outer:'Lower lip',lip_upper_outer:'Upper lip',lip_philtrum:'Philtrum',ear_heel:'Ear heel',
    ear_lobule_connection:'Lobe attachment',eye_corner_outer:'Outer eye',eye_corner_inner:'Inner eye',mentolabial_fold:'Chin fold',mouth_corner:'Mouth corner'}
  return (map[family]||m.label)+({m:' · Centre',l:' · Left',r:' · Right'}[side]||'')
}
const faceList=customFaceLandmarks.map(m=>({...m,label:nameFace(m)}))
export function viewPoints(b,type,variant,includesFace=true){
  if(type==='joint')return b.jointNames.map((name,index)=>({index,label:name.replaceAll('_',' '),name}))
  if(type==='surface')return customKeypoints.filter(p=>variant==='head'?p.region==='head':includesFace||p.region!=='head').map(p=>({...p,label:p.name+' · '+pointLabel(p)}))
  return faceList
}
export function captureView(camera,w,h){
  const factor=1024/Math.max(w,h)
  const snap=cameraForScan(camera,Math.max(1,Math.round(w*factor)),Math.max(1,Math.round(h*factor)))
  return {...snap,matrixWorld:camera.matrixWorld.toArray(),landmarks:[],constraints:[]}
}
// All measurements stay in the same original image even after the browser
// resizes or the user adjusts registration units, scale, heading or offset.
export function moveViews(views,from,to){
  const delta=to.clone().multiply(from.clone().invert()),inv=delta.clone().invert()
  return views.map(v=>({...v,projectionMatrix:matrix(v.projectionMatrix).multiply(inv).toArray(),
    matrixWorld:delta.clone().multiply(matrix(v.matrixWorld)).toArray()}))
}
export function viewCamera(view){
  const m=view.projectionMatrix
  const camera=Math.hypot(m[3],m[7],m[11])>.000001?new PerspectiveCamera():new OrthographicCamera()
  const world=matrix(view.matrixWorld)
  world.decompose(camera.position,camera.quaternion,camera.scale)
  camera.scale.setScalar(1);camera.updateMatrixWorld()
  camera.projectionMatrix.copy(matrix(view.projectionMatrix).multiply(camera.matrixWorld))
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  return camera
}
export function viewportRect(view,w,h){
  const s=Math.min(w/view.width,h/view.height)
  const width=s*view.width,height=s*view.height
  return {x:(w-width)/2,y:(h-height)/2,width,height,s}
}
export function cameraSummary(views){
  const points=new Set()
  let joints=0,surfaces=0,faces=0,curves=0
  for(const v of views){
    if(v.curves)curves+=v.curves.filter(c=>!c.reviewOnly&&c.confidence>0).length
    for(const m of v.landmarks)if(m.confidence>0&&m.weight>0){points.add(m.index);faces++}
    for(const m of v.constraints)if(m.weight>0){if(m.isJoint)joints++;else surfaces++}
  }
  return {joints,surfaces,faces,curves,unique:points.size,all:joints+surfaces+faces+curves}
}
export function saveViews(s,includePins=false){
  return {format:'humanoit.views/1',variant:s.target.variant,matrix:s.target.matrix.toArray(),viewports:s.viewports,
    ...(includePins?{unit:'cm',keypoints:Array.from(s.pins,([index,position])=>({index,position})),cameraWeight:s.cameraWeight}:{})}
}
export function loadViews(input,target){
  const payload=typeof input==='string'?JSON.parse(input):input
  const valid=a=>Array.isArray(a)&&a.length===16&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<1e8)&&Math.abs(matrix(a).determinant())>1e-20
  check(['humanoit.views/1','ultrahuman.views/1'].includes(payload?.format)&&valid(payload.matrix),'Select a saved camera views file.')
  check(payload.variant===target.variant,'These views use a different mesh layout.')
  check(Array.isArray(payload.viewports)&&payload.viewports.length>0&&payload.viewports.length<=32,'Use 1 to 32 views.')
  const views=payload.viewports.map(v=>{
    check(v&&valid(v.projectionMatrix)&&valid(v.matrixWorld)&&[v.width,v.height].every(x=>Number.isInteger(x)&&x>0&&x<=4096),'Invalid camera data.')
    const next={width:v.width,height:v.height,matrixWorld:v.matrixWorld,projectionMatrix:v.projectionMatrix,landmarks:[],constraints:[]}
    check(Array.isArray(v.constraints)&&Array.isArray(v.landmarks)&&viewCount(v)<=512,'Invalid camera target list.')
    if(v.autoFramed===true)next.autoFramed=true
    if(v.curves){
      check(target.variant!=='body'||target.head,'Face contours require a head.')
      next.curves=checkedCurves(v,v.curves)
      if(v.alignCurves!=null)next.alignCurves=v.alignCurves!==false
      if(v.curveResampling!=null)next.curveResampling=v.curveResampling
    }
    const marks=viewMarks(v)
    for(const m of marks){
      const type=markType(m)
      check((type==='face'?faceByIndex.has(m.index)&&(target.variant!=='body'||target.head):
        target.variant!=='head'&&(type==='joint'||(pointByIndex.has(m.index)&&(target.variant!=='body'||target.head||m.index>=24049)))),'Unknown target for this surface.')
      const xy=targetPixel(v,m)
      check(xy.every((x,i)=>Number.isFinite(x)&&x>=0&&x<=(i?v.height:v.width)),'Point outside the camera frame.')
      placeMark(next,type,m.index,xy,m)
    }
    check(viewCount(next)===marks.length,'Duplicate point in the same view.')
    return next
  })
  const moved=moveViews(views,matrix(payload.matrix),target.matrix)
  packViews(moved,target.variant==='head')
  return moved
}
export function exampleMarkers(view,target,known){
  const marks=[]
  for(const m of customFaceLandmarks){
    if(!/^pt_(eye_corner_|mouth_corner_|lip_|mentolabial_fold_|browmiddle_)/.test(m.name))continue
    const p=new Vector3().fromArray(scanPoint(known,m.index,m.anchor)).applyMatrix4(target.matrix)
    const xy=projectScanPoint(view,p.toArray())?.position
    if(xy&&xy[0]>=0&&xy[0]<=view.width&&xy[1]>=0&&xy[1]<=view.height)marks.push({...m,position:xy})
  }
  return marks
}

export const curveNames=Object.freeze(['eyelid_upper','eyelid_lower','lip_upper_outer','lip_philtrum','lip_lower_outer','nasolabial']
  .flatMap(family=>['r','l'].map(side=>'crv_'+family+'_'+side)))
export function curveLabel(name){
  const text=name.slice(4,-2).replaceAll('_',' ')
  return text[0].toUpperCase()+text.slice(1)+(name.at(-1)==='l'?' · Left':' · Right')
}
export function checkedCurves(view,curves){
  check(Array.isArray(curves)&&curves.length<=curveNames.length,'Invalid number of contours.')
  const seen=new Set()
  return curves.map(({name,points,confidence=1,reviewOnly=false})=>{
    check(curveNames.includes(name)&&!seen.has(name),'Unknown or duplicate face curve.')
    seen.add(name)
    check(Number.isFinite(confidence)&&confidence>=0&&confidence<=1&&Array.isArray(points)&&points.length>=2&&points.length<=256,'Invalid face contour.')
    check(typeof reviewOnly==='boolean','Invalid curve mode.')
    return {name,confidence,...(reviewOnly?{reviewOnly}:{}),points:points.map(p=>{
      check(Array.isArray(p)&&p.length===2&&p.every((x,i)=>Number.isFinite(x)&&x>=0&&x<=(i?view.height:view.width)),'Contour outside this view.')
      return p.slice()
    })}
  })
}
// A correction is local to its curve. Keep endpoints fixed except when the
// endpoint itself is selected. Use cosine falloff instead of a sharp corner.
export function moveCurve(view,curve,index,xy,radius=4){
  const delta=xy.map((x,k)=>x-curve.points[index][k])
  const points=curve.points.map((p,i)=>{
    const dist=Math.abs(i-index)
    if(dist>=radius||(dist>0&&(i===0||i===curve.points.length-1)))return p
    const weight=.5*(1+Math.cos(Math.PI*dist/radius))
    return p.map((v,k)=>Math.max(0,Math.min(k?view.height:view.width,v+delta[k]*weight)))
  })
  return {...curve,points}
}
