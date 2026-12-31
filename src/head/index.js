import {fittedHeadScale} from './scale.js'
import tables from '../epic/tables.js'
import {mirrorVertex,motionMirror} from './symmetry.js'
import {surfaceCoordinate} from '../epic/bind.js'
import {migrateEye} from './eye-migration.js'
import {fitLashGuides} from './lash-guides.js'
import {jawCalibration,migrateDentalPoints} from './dental-placement.js'
import {seatMouth} from './oral-placement.js'
import {crownTransfer} from './crown-transfer.js'
import {applyPartOffsets} from './part-offsets.js'
import {dentalFrames,jawMatrix} from './dental-frame.js'
import {createCoupling} from './coupling.js'
import {createWeld} from './weld.js'
import {headLandmarks} from '../epic/head-landmarks.js'
import {headFrame as frame} from './projection.js'
import {shapeCrowns,styleSmile} from './dental-identity.js'
import {neckBlend} from './neck.js'
import {createSupport} from './support.js'
import {jawFit} from './jaw.js'
import {proportionFit} from './proportions.js'
import {smileCorrective,cheekCorrective} from './smile.js'
import {lipContact} from './lip-contact.js'
import {facialActions} from './performance.js'
import {createRegions,applyTransformEdit} from './regions.js'
import {bindFaceModel} from '../conform/face-projection.js'
import {createDmt} from './dmt.js'
import {enableHandleMath} from './handle-math.js'
import {makeStrokeTool} from './strokes.js'
import {ocularFit} from './ocular.js'
import {precisionLayer,lidClosure,bindLidTravel,storeLidTravel} from './precision.js'
import {smoothingLayer,smoothingPins} from './smoothing.js'
import {wrapLayer} from './wrap.js'
import {headCacheKey} from './cache-key.js'
import {createAnatomy} from './anatomy.js'
import {readHead,HEAD,JOINTS,LEFT,RIGHT,LIDS} from './archive.js'
import {readLibrary,registerNeutral as storeNeutral,nativeIdentity,importedNeutral} from './library.js'
import {markerSet,measurements} from './landmarks.js'
import {createIdentity,shapeDelta,registerPreset} from './identity.js'
import {createRelief} from './relief.js'
import {browMechanics,browMuscles} from './brow-muscles.js'
import {createTissue} from './tissue/index.js'
import {createRig,expressionMap,fittedBind} from './rig.js'
import {controls,expressions,expressionPresets,allExpressionPresets,lashes,teethControls,presets,allPresets} from './catalog.js'

export {controls,expressions,expressionPresets,lashes,teethControls,presets}
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
function addMode(native,offset,modes,scales,id,amount){
  if(!amount||id<0||id>=scales.length)return
  const n=modes.length/scales.length,k=id*n,w=scales[id]*amount
  for(let j=0;j<n;j++)native[offset+j]+=modes[k+j]*w
}
function dentalSettings(settings,dentalField){
  const {jawOpen,templateCrown,...dentition}=settings.teeth??{}
  if(settings.faceFidelity===true&&dentalField)dentition.templateCrown=dentalField
  return dentition
}
function fitVariants(db,delta,{teeth={},lashes:style='default'},imported){
  const native=db.native.slice()
  if(imported?.clean){
    native.set(imported.mesh.subarray(0,LIDS*3))
    // A clean legacy scan still has the former dental part order.
    if(db.teethMask)for(const [id,keep] of db.teethMask.entries()){
      if(keep)continue
      const j=3*(HEAD+id)
      for(let i=j;i<j+3;i++)native[i]=db.native[i]+delta[i+JOINTS*3]
    }
  }else for(let i=0;i<LIDS*3;i++)native[i]+=delta[i+JOINTS*3]
  shapeCrowns(db,native,HEAD*3,LEFT-HEAD,teeth)
  const lash=typeof style==='number'?style:lashes.findIndex(x=>x.id===style)
  // Apply the centroid translation of the roots to each
  // connected strip, before variants or expression skinning.
  if(db.assetLashes)native.set(db.assetLashes,LIDS*3)
  let index=0
  for(let i=0;i<db.stripCounts.length;i++){
    for(let k=0;k<3;k++){
      let d=0
      const start=db.rootOffsets[i],end=db.rootOffsets[i+1]
      if(db.rootWeights){
        for(let j=start;j<end;j++)d+=db.rootWeights[j]*delta[(JOINTS+db.rootIds[j])*3+k]
      }else{
        for(let j=start;j<end;j++)d+=delta[(JOINTS+db.rootIds[j])*3+k]
        d/=end-start
      }
      for(let j=0;j<2*db.stripCounts[i];j++)native[(LIDS+db.strips[index+j])*3+k]+=d
    }
    index+=db.stripCounts[i]*2
  }
  if(imported?.clean&&imported.eyelashes)native.set(imported.eyelashes,LIDS*3)
  else if(imported?.lashCorrection){
    const correction=imported.lashCorrection
    for(let i=0;i<correction.length;i++)native[i+LIDS*3]+=correction[i]
  }
  if(lash>0)addMode(native,LIDS*3,db.lashModes,db.lashModesScale,lash-1,1)
  return native
}

function toAnchor(anchor,db,vertices,out=new Float32Array(vertices.length)){
  const a=db.fit
  for(let i=0;i<out.length;i+=3){
    const face=i<HEAD*3,k=face?db.mask[i/3]:1
    const x=vertices[i]-(face?db.native[i]:0)
    const y=vertices[i+1]-(face?db.native[i+1]:0)
    const z=vertices[i+2]-(face?db.native[i+2]:0)
    for(let c=0;c<3;c++){
      const j=c*4
      out[i+c]=(face?anchor[i+c]:0)+.01*k*(a[j]*x+a[j+1]*y+a[j+2]*z+(face?0:a[j+3]))
    }
  }
  return out
}

/**
 * The head is fitted in its own template frame, then applied as a displacement
 * to the welded body before posing. Input arrays are never mutated. Forward
 * the returned rest.head to portrait.update via m.head or m.rest.head.
 */
export async function loadHead(data,options={}){
  if(!data?.anchor||data.anchor.length!==54412*3)throw Error('The face template requires the welded body')
  const db=await readHead(options)
  const nativePresets=readLibrary(db)
  const listing=markerSet(db),identity=createIdentity(db,listing,finishDonor,
    (patches,target,receiver)=>storeLidTravel(db,anchor,closeLids,patches,target,receiver))
  const stroke=makeStrokeTool(db,listing,identity)
  let weld,recipe,picker
  async function enablePicking(){
    if(!picker){
      const {createPicker}=await import('./picking.js')
      picker=await createPicker(data.anchor,data.triangles,db)
    }
    return picker
  }
  let preparingCreator
  async function enableCreator(){
    if(db.dmt)return
    preparingCreator??=prepareCreator().finally(()=>{preparingCreator=null})
    return preparingCreator
  }
  async function prepareCreator(){
    const {readFaceFitModel}=await import('../conform/face-fit-model.js')
    const [model]=await Promise.all([readFaceFitModel(),enableHandleMath()])
    const projection=bindFaceModel(db,model)
    db.regions=createRegions(projection,db)
    db.dmt=createDmt(projection)
    identityKey=geometryKey=shapeKey=undefined
  }
  const keyForInfo=headCacheKey(),keyForShape=headCacheKey(),keyForFit=headCacheKey(),keyForView=headCacheKey()
  let infoKey,info
  function transformInfo(h,id){
    if(!db.regions)return
    const key=keyForInfo(h,id)
    if(key!==infoKey){
      info=db.regions.bounds(identity(h),id)
      infoKey=key
    }
    return info
  }
  function editRegion(h,before,mark,field,value,soft){
    if(!db.regions)throw Error('The Creator transform tool is still loading.')
    return applyTransformEdit(db,identity,h,before,mark,field,value,soft)
  }
  const rig=createRig(db,data.anchor),relief=createRelief(db)
  const express=expressionMap(db,browMechanics(db,rig,v=>toAnchor(data.anchor,db,v),data))
  const jointsOnly=expressionMap(db),volume=createTissue(data)
  const {anchor}=data,bindInverse=frame(anchor,headLandmarks).invert()
  const compress=smileCorrective(db,anchor),blendNeck=neckBlend(anchor)
  const base=toAnchor(anchor,db,db.native)
  const precision=precisionLayer(db,anchor),closeLids=lidClosure(db,anchor)
  // Keep the field attached to the displayed head. A thumbnail or a
  // comparison may have evaluated a different identity since the last draw.
  const fields=new WeakMap()
  const facePreview=head=>({levels:fields.get(head?.anchor)})
  let relax,unfiltered,smoothingKey,fieldState
  const calibration=jawCalibration(db)
  const support=createSupport(calibration.model,anchor)
  const sculpt=createAnatomy(db,anchor),jaw=jawFit(calibration.model,anchor),orbit=ocularFit(db,anchor),proportion=proportionFit(calibration.model,anchor)
  let socket,patches,wrapped
  const layout={dnaToAnchor:db.fit,lashBase:base.slice(LIDS*3),blinkLeft:db.raw.indexOf('eyeBlinkL'),blinkRight:db.raw.indexOf('eyeBlinkR'),teethBase:base.slice(HEAD*3,LEFT*3),eyeLeftBase:base.slice(LEFT*3,RIGHT*3),eyeRightBase:base.slice(RIGHT*3,LIDS*3),teeth:db.teethFaces,toothUV:db.toothUV,eyeLeft:db.eyeLeftFaces,eyeRight:db.eyeRightFaces,
    lashAtlas:{vertex:db.lashAtlasVertex,faces:db.lashAtlasFaces,uv:db.lashAtlasUV,fans:db.lashFans},
    strips:db.strips,stripCounts:db.stripCounts,stripTop:db.stripTop}
  if(db.proceduralMouth)layout.proceduralMouth=true
  layout.jaws=dentalFrames(db,layout.teethBase)
  db.jaws=layout.jaws
  db.contactTriangles=data.triangles
  const cheeks=new WeakMap(),mirror=motionMirror(db)
  let identityKey,delta,dentalField,geometryKey,cached,imported,shapeKey,projected
  async function migrateDental(points,{sculpt=false}={}){
    const {converted}=await import('../character/compatibility.js')
    const frames=await converted('dental-frames')
    return migrateDentalPoints(db,points,frames,sculpt?await converted('dental-edits'):null)
  }
  function registerNeutral(id,snapshot){
    const entry=storeNeutral(db,id,snapshot),input=entry.imported
    if(input.eyelashes&&!input.lashCorrection){
      const prediction=fitVariants(db,input.displacement,{})
      input.lashCorrection=input.eyelashes.map((x,i)=>x-prediction[LIDS*3+i])
    }
    identityKey=geometryKey=shapeKey=undefined
    return id
  }
  // A scan may be checked on the current body before Apply. The disposable
  // identity lives only during the synchronous neutral evaluation.
  let previewId=0
  function withTemporaryNeutral(snapshot,evaluate){
    let id
    do{id='dna:scan-preview-'+(++previewId)}while(db.identities.has(id))
    try{return evaluate(registerNeutral(id,snapshot))}
    finally{
      db.identities.delete(id)
      identityKey=geometryKey=shapeKey=infoKey=undefined
    }
  }
  // Capture the patch solve and the final sculpt at the same instant. No
  // expression, eyelash style or dental variant enters the shape.
  async function archiveFace(settings){
    await enableCreator()
    const {encodeFace}=await import('../state/face.js')
    fit(settings)
    return encodeFace(db,patches,delta,listing.markers(settings),settings)
  }
  async function openFaceState(id,state){
    await enableCreator()
    const {decodeFace}=await import('../state/face.js')
    const entry=decodeFace(db,id,state)
    if(db.dentalPins){
      const {migrateArchiveEdits}=await import('./dental-edits.js')
      await migrateArchiveEdits(db,state,entry)
    }
    db.identities.set(id,entry)
    identityKey=geometryKey=shapeKey=infoKey=undefined
    return id
  }
  function hasIdentity(id){
    return Object.hasOwn(allPresets,id)||!!nativeIdentity(db,id)
  }
  function fitShape(base,{anatomy,precision:points,wrap,neckInfluence}){
    const structure=proportion(jaw(base,anatomy),anatomy)
    const shaped=sculpt(calibration.place(base,support(structure,anatomy)),anatomy)
    const eyes=orbit(rig.browRest(shaped,anatomy),anatomy)
    if(wrap){
      // The dense solver protects the lid margins. Bake the result into
      // both rest poses so a blink fades only the authored lid and point
      // edits. Sharing the arrays keeps the existing fast path for playback.
      wrapped??=wrapLayer(db)
      const {open,rest}=eyes
      eyes.open=wrapped(open,wrap)
      eyes.rest=rest===open?eyes.open:wrapped(rest,wrap)
    }
    return {eyes,shape:blendNeck(precision(eyes.open,points),neckInfluence)}
  }
  function smoothShape(base,settings,preview){
    if(!settings.smoothing&&!settings.localSmoothing)return base
    relax??=smoothingLayer(db,anchor,data.triangles)
    return relax(base,settings.smoothing,smoothingPins(listing,settings),preview,settings.localSmoothing)
  }
  function finishDonor(base,settings,state){
    const {shape,eyes}=fitShape(base,settings)
    if(state)bindLidTravel(db,eyes,state,settings)
    return {shape:smoothShape(shape,settings),eyes}
  }
  function fit(settings,preview){
    const {expression,rawExpression,faceFidelity,tissue,smileCompression,smileStyle,teeth,lashes,precision:points,wrap,smoothing,localSmoothing,anatomy,hfVariant,hfStrength,hfRegions,hfIterations,neckFit,...shape}=settings
    const key=keyForShape(shape)
    if(key!==shapeKey){
      const entry=importedNeutral(db,shape)
      patches=identity(shape)
      projected=entry?.clean?entry.displacement:shapeDelta(db,patches,shape)
      shapeKey=key
    }
    const id=keyForFit({wrap},key,points,anatomy,hfVariant,hfStrength,hfRegions,hfIterations)
    if(id!==identityKey){
      const result=fitShape(relief(projected,settings),settings)
      socket=result.eyes
      bindLidTravel(db,socket,patches,settings)
      unfiltered=result.shape
      smoothingKey=undefined
      identityKey=id
    }
    const transfer=faceFidelity===true&&!!settings.partOffsets?.teeth
    const finish=JSON.stringify([smoothing,localSmoothing,!!preview,transfer])
    if(finish!==smoothingKey){
      imported=importedNeutral(db,shape)
      fieldState=preview??{}
      const before=smoothShape(unfiltered,settings,fieldState)
      const adjusted=applyPartOffsets(before,settings.partOffsets)
      delta=seatMouth(db,adjusted)
      dentalField=transfer?crownTransfer(db,layout.jaws,before,delta):undefined
      if(imported&&adjusted!==projected)imported.clean=false
      smoothingKey=finish
    }
    return fitVariants(db,delta,settings,imported)
  }
  // Snapshot for the DNA writer in SKM_Face native units. Do not bake the
  // current expression, motion, body fit, metres conversion or viewport pose.
  function neutral(settings={}){
    const p=fit(settings)
    const part=(lo,hi)=>p.subarray(3*lo,hi===undefined?p.length:3*hi)
    const joints=db.bindOrigin.slice(),jointDelta=delta.slice(0,JOINTS*3)
    if(imported?.clean)joints.set(imported.joints)
    else for(let i=0;i<joints.length;i++)joints[i]+=jointDelta[i]
    const modelVertices=db.mean.slice()
    for(let i=0;i<modelVertices.length;i++)modelVertices[i]+=delta[i]
    return {
      ...(db.teethMask&&{teethMask:db.teethMask.slice()}),
      ...(db.dentalPins&&{generatedDental:true}),
      head:part(0,HEAD),teeth:part(HEAD,LEFT),eyeLeft:part(LEFT,RIGHT),eyeRight:part(RIGHT,LIDS),eyelashes:part(LIDS),
      ...(db.fieldOffsets&&{rigGraph:1}),
      joints,jointDelta,modelVertices,bindLocal:fittedBind(db,delta),bindRot:db.bindRot.slice(),parents:db.parents.slice(),
      skinIds:db.skinIds.slice(),skinWeights:db.skinWeights.slice(),skinOffsets:db.skinOffsets.slice()
    }
  }
  // Immutable local face binding in the DNA reference frame. Joined rigs
  // remap the 27 shared body joints by name, never by storage index.
  function binding(settings={}){
    if(db.jointNames?.length!==JOINTS)throw Error('The face binding tables need to be refreshed.')
    const fit=neutral(settings),base=delta
    return {...fit,jointNames:db.jointNames.slice(),mask:db.mask.slice(),transform:db.fit.slice(),
      jawPins:layout.jaws.flatMap(frame=>frame.ids),
      ...(db.fieldOffsets&&{fieldOffsets:db.fieldOffsets.slice(),fieldIds:db.fieldIds.slice(),fieldGains:db.fieldGains.slice()}),
      channels:(raw,output)=>rig.channels(base,styleSmile(db,raw,settings.smileStyle),output,settings.anatomy),raw:pose=>express(settings.faceFidelity===true?{...pose,faceFidelity:true}:pose,fit.head,base)}
  }
  // Capture the fitted identity once. A live eye preview reuses this
  // palette without changing the authored geometry cache or body solver.
  function previewState(settings){
    const rest=fit(settings)
    const entry=imported&&{clean:imported.clean,mesh:imported.mesh,eyelashes:imported.eyelashes,lashCorrection:imported.lashCorrection}
    return {rest,base:delta,lids:socket,entry,dentalField}
  }
  // Workers only need the skin palette, expression channels and variants.
  // Slice views here so cloning a small table never copies the whole archive.
  function motionTables(){
    // A face-only refresh can enable contact on an existing worker. Share
    // its body topology across the structured clone instead of copying it.
    const tables={jaws:layout.jaws,mirror:db.symmetry?{...mirror}:mirror.slice(),contactTriangles:data.triangles}
    for(const key of ['raw','native','fit','mask','toothUV','teethMask','assetLashes',
      'stripCounts','rootOffsets','rootIds','rootWeights','strips','lashModes','lashModesScale','psdRows','psdCols',
      'psdValues','psdCurveOffsets','jointControlOffsets','jointChannels','jointValues','parents','bindLocal',
      'fieldOffsets','fieldIds','fieldGains',
      'bindRot','bindOrigin','skinWeights','skinOffsets','skinIds']){
      tables[key]=db[key]?.slice()
    }
    return tables
  }
  function previewPose(settings){
    return poseFromFit(db,anchor,settings,previewState(settings),rig,closeLids,compress)
  }
  // The bare local joint solve isolates the part of a mapped pose carried
  // by skinning. Keep all joint correctives and the fitted bind unchanged.
  function previewJoints(settings){
    const {rest,base}=previewState(settings)
    const tmp=new Float32Array(rest.length)
    return raw=>toAnchor(anchor,db,rig(rest,base,styleSmile(db,raw,settings.smileStyle),tmp,undefined,settings.anatomy))
  }
  function presentation(settings,inspectTeeth,preview){
    // The body solver owns neck placement. It does not alter the local
    // identity, facial smoothing, eyelashes or expression.
    const {neckFit,...local}=settings
    const key=keyForView(local,inspectTeeth,!!preview)
    if(key!==geometryKey){
      let fitted=fit(settings,preview)
      // Solve contacts in the fitted identity before applying expression.
      const resting=toAnchor(anchor,db,fitted)
      const restMouth=resting.subarray(3*HEAD,3*LEFT)
      const [upper,lower]=layout.jaws.map(j=>jawMatrix(j,restMouth))
      const closedFrame=upper.invert().multiply(lower).elements
      // Only the named muscle controls switch to the volume. Direct joint
      // edits, gaze and the legacy brow channels retain their native behavior.
      // Bind to the resting surface before the lid or pose correctives run.
      const expr=typeof settings.expression==='string'?allExpressionPresets[settings.expression]?.values:settings.expression
      const simulate=settings.tissue===true&&!inspectTeeth&&browMuscles.some(([id])=>expr?.[id]>0)
      const rest=simulate?toAnchor(anchor,db,fitted).subarray(0,LIDS*3):null
      const raw=inspectTeeth?new Float32Array(263):(simulate?jointsOnly:express)(settings,fitted,delta)
      const posing=closeLids(delta,socket.open,raw,socket)
      if(posing!==delta)fitted=fitVariants(db,posing,settings,imported)
      // The inspection pose uses the ordinary facial rig. It never enters
      // the stored expression, neutral DNA, or animation tracks.
      let pose
      if(inspectTeeth){
        const width=Math.abs(resting[3*6135]-resting[3*12074])
        const depth=resting[3*12104+1]-resting[3*12071+1]
        const spread=clamp(.63+(.050-width)*12,.31,.8)
        const exposure=clamp((depth-.018)*12,-.13,.11)
        const open=clamp(settings.teeth?.jawOpen??0,0,1)
        pose=jointsOnly({expression:{smile:.62,stretch:spread,upperLip:clamp(.95+exposure,0,1),
          lowerLip:clamp(.897+exposure+.105*open,0,1),jawOpen:.052+.898*open+.092*open*(1-open)}})
      }else pose=styleSmile(db,raw,settings.smileStyle)
      const posed=toAnchor(anchor,db,rig(fitted,posing,pose,undefined,undefined,settings.anatomy))
      const p=inspectTeeth?posed:compress(posed,raw,settings.smileCompression)
      if(simulate)volume.deform(rest,p.subarray(0,HEAD*3),expr)
      const part=(lo,hi)=>p.subarray(3*lo,hi===undefined?p.length:3*hi)
      const dentition=dentalSettings(settings,dentalField)
      cached={brows:settings.anatomy,scale:fittedHeadScale(settings.scale),anchor:part(0,HEAD),teeth:part(HEAD,LEFT),eyeLeft:part(LEFT,RIGHT),eyeRight:part(RIGHT,LIDS),
        dentition:{...dentition,closedFrame},lashes:part(LIDS),lashStyle:settings.lashes??'default',inspectTeeth,raw,layout}
      if(settings.faceFidelity===true){
        cached.faceFidelity=true
        if(!cheeks.has(delta))cheeks.set(delta,cheekCorrective(resting,mirror))
        correctSurface(db,mirror,anchor,p,pose,inspectTeeth?0:expr?.seal,cheeks.get(delta),cached)
      }
      if(fieldState.levels)fields.set(cached.anchor,fieldState.levels)
      // The coupled body subtracts this local shape before applying the
      // current sculpt. Both surfaces need the same neck attenuation.
      recipe={projected:settings.faceFidelity===true?blendNeck(projected,settings.neckInfluence):projected}
      geometryKey=key
    }
  }
  function couple(rest,settings={},inspectTeeth=false,preview){
    if(!db.regions)throw Error('Load the Creator solver before fitting a face to a body.')
    weld??=createWeld(db,createCoupling(db,data),anchor,toAnchor)
    presentation(settings,inspectTeeth,preview)
    return weld(rest,cached,recipe)
  }
  function apply(rest,settings={},inspectTeeth=false,preview){
    presentation(settings,inspectTeeth,preview)
    const p=rest.positions.slice(),d=cached.anchor
    const m=frame(p,headLandmarks).multiply(bindInverse).elements
    for(let i=0;i<d.length;i+=3){
      const x=d[i]-anchor[i],y=d[i+1]-anchor[i+1],z=d[i+2]-anchor[i+2]
      p[i]+=m[0]*x+m[4]*y+m[8]*z
      p[i+1]+=m[1]*x+m[5]*y+m[9]*z
      p[i+2]+=m[2]*x+m[6]*y+m[10]*z
    }
    // The collar attachments reference actual vertices on the head.
    // Keep the same offsets as the unedited body when a patch moves.
    const joints=rest.joints?.slice()
    if(joints&&data.surface)for(const [v,j] of data.surface)if((v[0]??v)<HEAD)for(let c=0;c<3;c++){
      joints[3*j+c]+=surfaceCoordinate(p,v,c)-surfaceCoordinate(rest.positions,v,c)
    }
    return {...rest,positions:p,joints,head:cached,headProjection:m}
  }
  for(const [id,{settings}] of Object.entries(allPresets)){
    if(!settings)continue
    fit(settings)
    registerPreset(db,id,identity(settings),delta,listing.markers(settings).map(m=>m.vertex))
  }
  options.onProgress?.(1)
  const mappedExpressions=import.meta.env?.HUMANOIT_PROFILE_ONLY?db.mappedExpressions:tables['rig/mapping.json']
  return {controls,presets,nativePresets,expressions,expressionPresets,teethControls,lashes,rawControls:db.raw,mappedExpressions,reliefCount:db.reliefCount??0,
    precisionOffset:precision.offset,facePreview,
    ...(db.dentalPins&&{migrateDental,dentalPins:db.dentalPins.flat()}),
    ...(db.eyeRings&&{migrateEye}),
    ...(db.lashVariation&&{migrateLashes:points=>fitLashGuides(db,points)}),
    ...listing,stroke,enableCreator,enablePicking,get picker(){return picker},transformInfo,editRegion,get direct(){return !!db.dmt},
    mirrorVertex:id=>mirrorVertex(db,id),mirrorPoint:db.symmetry?.point,canDetail:id=>id>=0&&id<HEAD&&db.mask[id]>=.9,apply,couple,previewPose,previewJoints,previewState,motionTables,neutral,binding,archiveFace,openFaceState,hasIdentity,registerNeutral,withTemporaryNeutral,measure:measurements(db)}
}

function correctSurface(db,mirror,anchor,p,pose,seal,cheeks,head){
  const actions=facialActions(db.raw,pose,seal)
  cheeks(p,actions)
  if(actions.mouthActivity)lipContact(anchor,mirror,p,actions,head,db.contactTriangles)
}

// A worker can animate the exact fitted identity, including imported faces,
// without loading project storage or running the identity fitter again.
export function poseFromFit(db,anchor,settings,{rest,base,lids,entry,dentalField},rig=createRig(db,anchor),closeLids=lidClosure(db,anchor),compress=smileCorrective(db,anchor)){
  const tmp=new Float32Array(rest.length)
  let cheeks,head,mirror
  if(settings.faceFidelity===true){
    mirror=motionMirror(db)
    const resting=toAnchor(anchor,db,rest)
    cheeks=cheekCorrective(resting,mirror)
    const dentition=dentalSettings(settings,dentalField)
    if(db.jaws){
      const [upper,lower]=db.jaws.map(j=>jawMatrix(j,resting.subarray(3*HEAD,3*LEFT)))
      dentition.closedFrame=upper.invert().multiply(lower).elements
    }
    head={layout:{jaws:db.jaws},dentition}
  }
  return (raw,out,seal=settings.expression?.seal)=>{
    const pose=closeLids(base,lids.open,raw,lids)
    const fitted=pose===base?rest:fitVariants(db,pose,settings,entry)
    const styled=styleSmile(db,raw,settings.smileStyle)
    const p=compress(toAnchor(anchor,db,rig(fitted,pose,styled,tmp,undefined,settings.anatomy),out),raw,settings.smileCompression)
    if(cheeks){
      head.teeth=p.subarray(3*HEAD,3*LEFT)
      correctSurface(db,mirror,anchor,p,styled,seal,cheeks,head)
    }
    return p
  }
}

export {frame as headFrame}
