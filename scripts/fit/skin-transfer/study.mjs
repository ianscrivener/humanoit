// Run only in a local development editor, on the same private project and
// approved PNGs as the render lab. No editor writes or network submission.
import {reviewFrame} from '../../../src/automation/review-capture.js'
import {mapSize as N} from '../../../src/skin/face-map.js'
import {hashes,loadPacket} from '../render-lab/packet.mjs'
import {meshFromFrame} from './mesh.mjs'
import {analyzePair,checkCalibration} from './analysis.mjs'
import {verifyResponse} from './validation.mjs'

function encode(width,height,rgba){
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  canvas.getContext('2d').putImageData(new ImageData(rgba,width,height),0,0)
  return canvas.toDataURL('image/png').split(',')[1]
}

async function weighted(view,file){
  if(!file)return view
  const image=await createImageBitmap(file)
  const {width,height}=view
  try{
    if(image.width!==width||image.height!==height)throw Error('Use a brush mask on the calibrated render grid.')
    const canvas=document.createElement('canvas')
    canvas.width=width;canvas.height=height
    const g=canvas.getContext('2d')
    g.drawImage(image,0,0)
    const {data}=g.getImageData(0,0,width,height)
    const mask=Uint8Array.from({length:width*height},(_,i)=>Math.round(data[4*i]*data[4*i+3]/255))
    return {...view,mask}
  }finally{image.close()}
}

function coverage({status,confidence}){
  const rgba=new Uint8ClampedArray(4*N*N)
  for(let i=0;i<N*N;i++){
    const j=4*((N-1-Math.floor(i/N))*N+i%N)
    const colors=[[26,26,26],[73,100,162],[154,103,49],[31,85+170*confidence[i],87],[233,67,82]]
    rgba.set([...colors[status[i]],255],j)
  }
  return encode(N,N,rgba)
}

export async function verify(ctx,frame,views,result,skin){
  const {nativeScene}=await import('../render-lab/native.mjs')
  const {settings,relights}=views.report
  if(!settings||!Array.isArray(relights)||relights.length<2)
    throw Error('Calibrate the primary light and two relights before requesting a proposal.')
  const render=async look=>{
    const scene=await nativeScene({...ctx,s:{...ctx.s,look}},frame)
    const cameras=[views.front.camera,views.left.camera]
    try{return [settings,...relights].map(rig=>scene.draw(rig,views.front,{cameras}))}
    finally{scene.dispose()}
  }
  const {faceMap,skinMapDepth,skinMapRed}=skin
  const baseline=await render(ctx.s.look)
  const candidate=await render({...ctx.s.look,faceMap,skinMapDepth,skinMapRed})
  return verifyResponse(result,views,baseline,candidate)
}

export async function study(ctx,{front,side,packet,frontMask,leftMask,probes=[],propose=false,strength}){
  if(!import.meta.env?.DEV||!['localhost','127.0.0.1','[::1]'].includes(location.hostname))
    throw Error('Use a local development editor.')
  if(ctx.loading||ctx.pending||ctx.comparing||ctx.motion?.active)
    throw Error('Pause playback and let the fitted project settle.')
  const lab=packet instanceof Blob?await loadPacket(packet):packet
  const {body,s,model}=ctx
  const frame=reviewFrame(ctx,'head')
  const ids=await hashes(ctx,frame,front,side)
  checkCalibration(lab,ids)
  const views={...lab,front:await weighted(lab.front,frontMask),left:await weighted(lab.left,leftMask)}
  const result=analyzePair(meshFromFrame(body,frame),views,s.look,ids)
  const report={hashes:ids,gates:lab.report.gates,...result.report}
  report.probes=probes.map(({view,x,y})=>{
    if(!['front','left'].includes(view))throw Error('Choose a front or left probe.')
    return {view,...result[view].inspect(x,y)}
  })
  const images={'coverage.png':coverage(result.fused.map)}
  for(const angle of ['front','left']){
    const {width,height}=views[angle]
    images[angle+'-evidence.png']=encode(width,height,result[angle].diagnostic)
  }
  if(body!==ctx.body||s!==ctx.s||model!==ctx.model)throw Error('Project changed during study.')
  let candidate=null
  if(propose){
    if(s.look.textureOverrides&&s.attachments.mapFaceBaseColor&&(s.look.mapFaceStrength??100)>0)
      throw Error('Active Face 1001 base color overrides pigment. Calibrate with the intended skin source first.')
    const offer=result.propose(strength)
    report.proposal=offer.stats
    if(offer.document){
      report.validation=await verify(ctx,frame,views,result,offer.document.skin)
      if(report.validation.pass)candidate=offer.document
    }
  }
  if(body!==ctx.body||s!==ctx.s||model!==ctx.model)throw Error('Project changed during verification.')
  checkCalibration(views,await hashes(ctx,reviewFrame(ctx,'head'),front,side))
  return {report,images,candidate}
}
