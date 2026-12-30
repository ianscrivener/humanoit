import {mirrorVertex} from './symmetry.js'
import {nativeIdentity} from './library.js'
import {HEAD} from './archive.js'
import {landmarkSupports} from './landmark-support.js'
const regionNames={
  skullTop:'Crown',skullSide:'Temple',skullBack:'Back of head',forhead:'Brow ridge',
  forheadTop:'Forehead',cheekbone:'Cheekbone',cheek:'Cheek',eye:'Eye',ear:'Ear',
  mouth:'Mouth',chin:'Chin',jaw:'Jaw',nose:'Nose',neck:'Neck'
}
const features={
  landmark_05:'Lower lip',landmark_06:'Upper lip',landmark_07:'Nasal bridge',landmark_08:'Forehead',landmark_09:'Under chin',
  landmark_20:'Throat',landmark_21:'Occiput',landmark_22:'Upper nape',landmark_23:'Nape',landmark_24:'Lower lip contour',
  landmark_25:'Smile line',landmark_26:'Outer eye corner',landmark_27:'Inner eye corner',landmark_28:'Upper lid',
  landmark_29:'Earlobe',landmark_30:'Cheekbone',landmark_31:'Inner brow',landmark_32:'Brow tail',landmark_33:'Brow arch',
  landmark_34:'Forehead side',landmark_35:'Jaw angle',landmark_36:'Cheek',landmark_37:'Chin width',landmark_38:'Upper lip contour',
  landmark_39:'Mouth corner',landmark_40:'Lip line',landmark_41:'Outer lid fold',landmark_42:'Inner lid fold',
  landmark_43:'Lower lid',landmark_44:'Lower helix',landmark_45:'Upper helix',landmark_46:'Nasal root',landmark_47:'Zygomatic arch',
  landmark_48:'Cranial width',landmark_49:'Jaw line',landmark_50:'Nostril wing',landmark_51:'Neck width',
  landmark_55:'Lip seal',landmark_63:'Glabella',landmark_64:'Crown',landmark_66:'Chin point',landmark_68:'Nose tip',
  landmark_69:'Nose base',landmark_76:'Tragus',landmark_77:'Nose sidewall',landmark_78:'Temple',landmark_79:'Occipital width'
}
const title=id=>regionNames[id.replace(/_[LR]$/,'')]||id
const suffix=id=>id.endsWith('_L')?' · L':id.endsWith('_R')?' · R':''
const other=id=>id.endsWith('_L')?id.slice(0,-1)+'R':id.endsWith('_R')?id.slice(0,-1)+'L':id

// Like the native editor, average the measured bounds with their reflection.
// Positions are offsets from patch centres in millimetres here.
function limits(db,p){
  const a=db.bounds[p.index],b=db.bounds[db.byName[other(p.id)].index]
  function side(k,rot){
    return a[k].map((v,i)=>{
      const flip=(i===0)!==rot
      const q=flip?-b[k^1][i]:b[k][i]
      const result=(v+q)*.5
      return rot?result:(result-p.origin[i])*10
    })
  }
  return {min:side(0,false),max:side(1,false),minRotation:side(2,true),maxRotation:side(3,true),
    minScale:(a[4]+b[4])*.5,maxScale:(a[5]+b[5])*.5}
}
export function markerSet(db){
  const gizmos=[]
  if(db.patches[0].border)db.markerSamples=landmarkSupports(db)
  const sample=mark=>{
    const support=db.markerSamples?.get(mark.vertex)
    if(support)mark.support=support
    return mark
  }
  for(const p of db.patches){
    const vertex=db.markers['gizmo_'+p.id]
    p.mirror=other(p.id)
    if(db.bounds)p.limits=limits(db,p)
    if(vertex===undefined)continue
    gizmos.push(sample({id:p.id,vertex,label:title(p.id)+suffix(p.id),mirror:p.mirror,region:p.id,limits:p.limits}))
  }
  const base=Object.entries(db.markers).filter(([name])=>name.startsWith('landmark_')).sort(([a],[b])=>a.localeCompare(b))
  const original=new Map(base.map(([id,v])=>[v,id]))
  let key,cache
  function markers({preset,added=[],removed=[],symmetry=true,pairedLayout=false}={}){
    symmetry=symmetry||pairedLayout
    const template=nativeIdentity(db,preset)
    const next=JSON.stringify([template?.id,added,removed,symmetry])
    if(next===key)return cache
    const ids=template?new Map(template.markers.map(v=>[v,original.get(v)||'vertex_'+v])):new Map(original)
    function add(v){
      if(!Number.isInteger(v)||v<0||v>=HEAD)return
      // A removed built-in point can be added again. The editor appends it
      // to the current list. The DMT matrix and .face use this order.
      ids.delete(v)
      ids.set(v,original.get(v)||'vertex_'+v)
    }
    for(const item of added){
      const v=Number(item?.vertex??item)
      add(v)
      if(symmetry)add(mirrorVertex(db,v))
    }
    const omit=new Set(removed.map(String))
    const out=[]
    for(const [vertex,id] of ids){
      const opposite=mirrorVertex(db,vertex)
      const mirror=ids.get(opposite)
      if(omit.has(id)||omit.has(String(vertex))||(symmetry&&(omit.has(mirror)||omit.has(String(opposite)))))continue
      const region=db.patches[db.strongest[vertex]].id
      const side=opposite===vertex?'':db.native[3*vertex]>0?' · L':' · R'
      const name=features[original.get(vertex)]||features[original.get(opposite)]||title(region)+' '+vertex
      out.push(sample({id,vertex,mirror,region,label:name+side,custom:!original.has(vertex)}))
    }
    key=next;cache=out
    return out
  }
  const keyFor=v=>original.get(v)||'vertex_'+v
  function pair(v){
    const other=mirrorVertex(db,v)
    if(!Number.isInteger(v)||v<0||v>=HEAD||other>=HEAD||mirrorVertex(db,other)!==v)throw Error('Choose a point on the editable face.')
    return v===other?[v]:[v,other]
  }
  function writeLayout(h,v,add){
    const both=pair(v),current=markers(h)
    if(add===current.some(m=>m.vertex===v))return false
    if(add&&current.length+both.length>512)throw Error('Remove another landmark before adding this pair.')
    const keys=both.flatMap(id=>[String(id),keyFor(id)])
    h.pairedLayout=true
    h.added=(h.added||[]).filter(x=>!both.includes(Number(x?.vertex??x)))
    h.removed=(h.removed||[]).filter(x=>!keys.includes(String(x)))
    if(add)h.added.push(v)
    else{
      h.removed.push(...both.map(keyFor))
      h.pins=(h.pins||[]).filter(id=>!keys.includes(id))
    }
    return true
  }
  return {gizmos,landmarks:markers(),markers,writeLayout}
}

export function measurements(db){
  const {points,markers}=db
  const gauges=[
    ['headWidth','Head width',markers.landmark_48,markers.landmark_65],
    ['faceHeight','Forehead to chin',markers.landmark_08,markers.landmark_66],
    ['cheekWidth','Cheekbone span',markers.landmark_47,markers.landmark_62],
    ['jawWidth','Jaw width',markers.landmark_35,markers.landmark_02],
    ['innerEyes','Inner eye distance',points.pt_eye_corner_inner_l,points.pt_eye_corner_inner_r],
    ['outerEyes','Outer eye distance',points.pt_eye_corner_outer_l,points.pt_eye_corner_outer_r],
    ['eyeWidthL','Eye width · L',points.pt_eye_corner_inner_l,points.pt_eye_corner_outer_l],
    ['eyeWidthR','Eye width · R',points.pt_eye_corner_inner_r,points.pt_eye_corner_outer_r],
    ['noseLength','Nose bridge to tip',markers.landmark_07,markers.landmark_68],
    ['noseWidth','Nose width',markers.landmark_50,markers.landmark_70],
    ['mouthWidth','Mouth width',points.pt_mouth_corner_l,points.pt_mouth_corner_r],
    ['lipHeight','Lip height',points.pt_lip_upper_outer_m,points.pt_lip_lower_outer_m],
    ['philtrum','Philtrum length',markers.landmark_69,points.pt_lip_upper_outer_m],
    ['chinHeight','Chin height',markers.landmark_05,markers.landmark_66]
  ]
  return m=>{
    const p=m.positions
    return gauges.map(([id,label,a,b])=>{
      const u=a*3,v=b*3
      const value=1000*Math.hypot(p[u]-p[v],p[u+1]-p[v+1],p[u+2]-p[v+2])
      return {id,label,a,b,value,unit:'mm'}
    })
  }
}
