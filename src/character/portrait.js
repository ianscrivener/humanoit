import {lashSurface} from './lash-surface.js'
import {lashLayout} from './lash-layout.js'
import {bindExpressions} from './expressions.js'
import {resolveFaceControls} from './face-controls.js'

export function attachPortrait(head,card){
  if(card.expressions)head.mappedExpressions=bindExpressions(card.rawControls,card.expressions)
  const {layout,fit,rawControls}=card
  if(layout.eyeRings!==undefined){
    if(!Array.isArray(layout.eyeRings)||layout.eyeRings.length!==2||
       !layout.eyeRings.every(ids=>Array.isArray(ids)&&ids.length===770&&new Set(ids).size===770&&
         ids.every(i=>Number.isInteger(i)&&i>=0&&i<770)))throw Error('Invalid globe rings')
    head.eyeRings=layout.eyeRings
  }
  if(layout.lashVariation!==undefined){
    if(layout.lashVariation!==1)throw Error('Invalid lash calibration')
    head.lashVariation=layout.lashVariation
  }
  let ribbons=layout,surface
  if(layout.lashSurface!==undefined){
    if(!(layout.lashSurface===1||layout.lashSurface===2&&layout.cardQuads)||!card.rootWeights)throw Error('Invalid lash surface version')
    ribbons=lashLayout(layout,card.assetLashes)
    if(layout.lashSurface===2){
      surface=lashSurface(layout,ribbons)
      head.lashFans=surface.fans
    }
  }
  if(card.rootWeights!==undefined){
    const {rootWeights,roots,rootOffsets}=card
    if(!Array.isArray(rootWeights)||rootWeights.length!==roots.length||
       !rootWeights.every(x=>Number.isFinite(x)&&x>0)||
       !roots.every(x=>Number.isInteger(x)&&x>=0&&x<fit.gains.length)||
       rootOffsets.length!==ribbons.stripCounts.length+1||rootOffsets[0]!==0||
       rootOffsets.at(-1)!==roots.length)throw Error('Invalid lash drivers')
    for(let i=1;i<rootOffsets.length;i++){
      const end=rootOffsets[i],start=rootOffsets[i-1]
      if(!Number.isInteger(end)||end<=start||end>roots.length)throw Error('Invalid lash driver range')
      let sum=0
      for(let j=start;j<end;j++)sum+=rootWeights[j]
      if(Math.abs(sum-1)>1e-6)throw Error('Invalid lash driver sum')
    }
    head.rootWeights=Float32Array.from(rootWeights)
  }
  if(layout.proceduralMouth!==undefined){
    const {mouthPivot,mouthFitPivot}=layout
    const pivot=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)
    if(layout.proceduralMouth!==1||!pivot(mouthPivot)||!pivot(mouthFitPivot)||
       layout.toothUV.length!==2*4246)throw Error('Invalid procedural mouth')
    // Saved transform edits refer to two different accumulation precisions.
    const region=head.patches.find(p=>p.id==='mouth')
    region.origin=mouthPivot.slice()
    region.fitOrigin=Float32Array.from(mouthFitPivot)
    if(layout.dentalPins){
      const {dentalPins,nosePivot,noseFitPivot}=layout
      if(!pivot(nosePivot)||!pivot(noseFitPivot)||!Array.isArray(dentalPins)||dentalPins.length!==2||
         !dentalPins.every((ids,j)=>pivot(ids)&&ids.every(i=>Number.isInteger(i)&&i>=0&&i<4246&&
           layout.toothUV[2*i+1]>=.6&&(layout.toothUV[2*i+1]>.801)===(j===0)))||
         new Set(dentalPins.flat()).size!==6)throw Error('Invalid dental calibration')
      const nose=head.patches.find(p=>p.id==='nose')
      nose.origin=nosePivot.slice()
      nose.fitOrigin=Float32Array.from(noseFitPivot)
      if(!Array.isArray(layout.jawSites)||layout.jawSites.length!==18||
         !layout.jawSites.every(Number.isFinite))throw Error('Invalid jaw calibration')
      head.jawSites=layout.jawSites
      head.dentalPins=dentalPins
    }
    head.proceduralMouth=true
    head.teethMask=Uint8Array.from({length:4246},(_,i)=>+(layout.toothUV[2*i+1]>=.6))
  }
  const {points,markers,limits}=card.faceControls===undefined?legacyControls(card):resolveFaceControls(head,card)
  for(const p of head.patches){
    if(limits[p.id])p.limits=limits[p.id]
    else if(p.id==='neck')p.limits={min:[0,0,0],max:[0,0,0],minRotation:[0,0,0],maxRotation:[0,0,0],minScale:1,maxScale:1}
    else throw Error('Missing face handle')
  }
  if(card.surfaceMirror===1){
    if(card.symmetry.size!==fit.gains.length)throw Error('Invalid facial symmetry')
    head.symmetry=card.symmetry
  }else{
    const mirror=Uint16Array.from(card.mirror)
    if(mirror.length!==fit.gains.length||mirror.some((j,i)=>mirror[j]!==i))throw Error('Invalid facial symmetry')
    head.mirror=mirror
  }
  Object.assign(head,{points,markers,raw:rawControls,library:[],
    fit:Float32Array.from(fit.transform),mask:Float32Array.from(fit.gains),
    eyeLeftFaces:Uint16Array.from(layout.eyeLeft),eyeRightFaces:Uint16Array.from(layout.eyeRight),
    teethFaces:Uint16Array.from(layout.teeth),toothUV:Float32Array.from(layout.toothUV),
    strips:Uint16Array.from(ribbons.strips),stripCounts:Uint16Array.from(ribbons.stripCounts),
    stripTop:Uint8Array.from(ribbons.stripTop),lashAtlasVertex:surface?.vertex??Uint16Array.from(ribbons.cardvertex),
    lashAtlasFaces:surface?.faces??Uint16Array.from(layout.cardfaces),lashAtlasUV:surface?.uv??Float32Array.from(layout.carduv),
    assetLashes:Float32Array.from(card.assetLashes),rootIds:Uint16Array.from(card.roots),
    rootOffsets:Uint32Array.from(card.rootOffsets)})
}

// Support installations that have not yet migrated their private profile.
function legacyControls({gauges,markers,handles=[]}){
  const gauge=id=>gauges.find(row=>row.id===id)
  const points={}
  for(const [name,id] of [['eye_corner_inner','innerEyes'],['eye_corner_outer','outerEyes'],['mouth_corner','mouthWidth']]){
    points['pt_'+name+'_l']=gauge(id).a
    points['pt_'+name+'_r']=gauge(id).b
  }
  points.pt_lip_upper_outer_m=gauge('lipHeight').a
  points.pt_lip_lower_outer_m=gauge('lipHeight').b
  const names=Object.fromEntries(markers.map(({id,vertex})=>[id,vertex]))
  const limits={}
  for(const handle of handles){
    names['gizmo_'+handle.id]=handle.vertex
    limits[handle.id]=handle.limits
  }
  return {points,markers:names,limits}
}
