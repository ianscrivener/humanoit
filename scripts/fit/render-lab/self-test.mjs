// Local integration check on the built-in head. No input files are needed.
// The generated map stays in the disposable QA context.
import {reviewFrame,captureBranch} from '../../../src/automation/review-capture.js'
import {nativeScene,full} from './native.mjs'
import {saveAsset} from '../../../src/app/storage.js'
import {replayNormals} from './replay.mjs'
import {parityStats} from './confidence.mjs'
import {meshFromFrame} from '../skin-transfer/mesh.mjs'
import {rasterize} from '../skin-transfer/projection.mjs'

function png(pixels){
  const g=new OffscreenCanvas(full.width,full.height).getContext('2d')
  g.putImageData(new ImageData(pixels,full.width,full.height),0,0)
  return g.canvas.convertToBlob()
}
// Exercise the same asset loader as a bundled normal using just this
// disposable browser context. The original editor state remains untouched.
async function testNormals(ctx,reference,baseline,packet){
  const canvas=new OffscreenCanvas(256,256),g=canvas.getContext('2d'),map=g.createImageData(256,256)
  for(let y=0;y<256;y++)for(let x=0;x<256;x++){
    const j=4*(x+y*256)
    map.data[j]=128+Math.round(32*Math.sin(.3*x))
    map.data[j+1]=128
    map.data[j+2]=251
    map.data[j+3]=255
  }
  g.putImageData(map,0,0)
  const bytes=new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
  const file=await saveAsset(bytes,'synthetic-face-normal.png')
  const test=Object.create(ctx)
  const look={...ctx.s.look,textureOverrides:true,mapFaceDetail:100,mapFaceStrength:100}
  Object.defineProperty(test,'s',{value:{...ctx.s,look,attachments:{...ctx.s.attachments,mapFaceNormal:file}}})
  const {report}=await replayNormals(test,{...reference,baseline,packet})
  const {normal,baselineParity,daylightParity,scores}=report
  if(report.ready||!report.diagnosticOnly||!normal.affected||normal.id!==file.id||
    normal.scatter!==0||report.scatterOnly||
    [scores.front.visible,scores.left.visible,scores.left.mouthCorner].some(group=>
      group.normalPixels<100||group.changed<100||group.error.improvement>=0))
    throw Error('Synthetic normal did not degrade the exact reference under the same lights')
  look.mapFaceScatter=100
  const study=await replayNormals(test,{...reference,baseline,packet})
  const scatter=study.report.scatterOnly
  if(study.report.normal.scatter!==1||!scatter||
    [scatter.front.visible,scatter.left.visible].some(g=>g.changed<100||g.normalMeanByte>.005))
    throw Error('Broad scan normals must change illumination while preserving the final surface normals')
  const frame=reviewFrame(test,'head')
  const scene=await nativeScene(test,frame)
  const channels={}
  try{
    const mesh=meshFromFrame(test.body,frame)
    const ray=rasterize(mesh,scene.cameras[1],full.width,full.height)
    for(const [name,channel] of Object.entries({pigment:1,specular:7,normal:8,pores:9,noDiffusion:0})){
      const rig=channel?scene.origin:{...scene.origin,scatter:0}
      const before=scene.draw(rig,full,{channel,only:1,withoutFaceScatter:true})[1]
      const after=scene.draw(rig,full,{channel,only:1})[1]
      const stats=parityStats(before,after)
      // At the neck the inspection shader blends its selected channel
      // with shaded cloth. Check the exposed head separately.
      let maxHead=0
      for(let i=0;i<ray.triangle.length;i++){
        const region=mesh.regions[ray.triangle[i]]
        if(!region||region==='Neck'||region==='Throat')continue
        for(let j=4*i;j<4*i+3;j++)maxHead=Math.max(maxHead,Math.abs(before[j]-after[j]))
      }
      if(stats.meanByte>.001||maxHead>1)throw Error('Face scatter changed '+name)
      channels[name]={meanByte:stats.meanByte,maxHead}
    }
  }finally{scene.dispose()}
  return {baselineParity,daylightParity,front:scores.front.visible.normalPixels,
    left:scores.left.visible.normalPixels,mouth:scores.left.mouthCorner.normalPixels,
    diffuseOnly:[scatter.front.visible.changed,scatter.left.visible.changed],channels}
}

export async function selfTest(ctx,{calibrate,savePacket,loadPacket}){
  const control=await captureBranch(ctx,'head',{guard:()=>{},signal:new AbortController().signal})
  const base=await calibrate(ctx,control)
  if(base.report.ready||base.report.gates.geometry||base.report.parity.some(p=>p.meanByte>.35))
    throw Error('Control replay or pending geometry guard failed')
  const lab=await nativeScene(ctx,reviewFrame(ctx,'head'))
  const known={...lab.origin,lightAngle:50,keyElevation:20,exposure:-.4,scatter:.55}
  let front,side
  try{[front,side]=await Promise.all(lab.draw(known,full).map(png))}
  finally{lab.dispose()}
  const result=await calibrate(ctx,{front,side,geometryApproved:true,diagnostics:true})
  if(Object.keys(result.sheets).length!==5||Object.values(result.sheets).some(blob=>blob.size<1024))
    throw Error('Missing private native lighting sheets')
  if(!result.report.corners.every(c=>c.change?.score>0))
    throw Error('Opposing side-light changes are missing at the mouth')
  const replay=await loadPacket(await savePacket(result))
  const {settings,lighting:{validation},coverage,ready,gates}=replay.report
  if(!ready||Math.abs(known.lightAngle-settings.lightAngle)>12||Math.abs(known.keyElevation-settings.keyElevation)>12||
    validation.final.score>=.6*validation.before.score||coverage.some(v=>v.reliable<1000))
    throw Error('Known lighting test failed '+JSON.stringify({settings,validation,gates}))
  for(const key of ['front','left']){
    const {exclude,confidence}=replay[key]
    if(!exclude.some(v=>v&4)||!exclude.some(v=>v&8)||!exclude.some(v=>v&2)||!confidence.some(v=>v>=128))
      throw Error('Missing sensitivity checks for '+key)
  }
  const normal=await testNormals(ctx,control,base.report,await savePacket(base))
  return {control:base.report.parity,normal,gates,key:{angle:settings.lightAngle,elevation:settings.keyElevation},
    validation:[validation.before.score,validation.final.score],reliable:coverage.map(v=>v.reliable),
    cornerChange:result.report.corners.map(c=>c.change.score),profile:result.report.profile.reliefMm}
}
