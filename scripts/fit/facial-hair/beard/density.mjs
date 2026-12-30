import {align,checkFrame,clamp,luminance,overlayChannels,quantile} from './alignment.mjs'
import {blur,evidence} from './evidence.mjs'

export function combine(model,texture){
  // Both terms are required. A drawn outline alone and a textured but
  // unmarked wrinkle both score zero. Keep true gaps between clusters.
  return Math.sqrt(clamp(model)*clamp(texture))*Math.min(1,model*4,texture*5)
}
const byte=x=>Math.round(255*clamp(x))
export function fitBeard(source,overlay){
  const reg=align(source,overlay),gray=luminance(source),channels=overlayChannels(overlay)
  const alignment=checkFrame(source,overlay,reg,gray,channels)
  const m=evidence(source,reg,gray,channels.opacity,overlay)
  const {width,height}=source,size=width*height
  const density=new Uint8Array(size),confidence=new Uint8Array(size),veto=new Uint8Array(size)
  const radius=reg.ipd*.02
  const ink=blur(m.ink,m.width,radius),hair=blur(m.hair,m.width,radius)
  const fineInk=blur(m.ink,m.width,radius*.4),fineHair=blur(m.hair,m.width,radius*.4)
  const peaks=[],supportedPeaks=[],ridge=[]
  for(let i=0;i<ink.length;i++){
    if(m.visibility[i]<.5||m.contact[i]<.5||ink[i]<.01)continue
    peaks.push(ink[i]);ridge.push(hair[i])
  }
  // Keep the field's scale unless unsupported ink would depress all of
  // the real strands. Cap its high percentile by the supported one.
  const texturePeak=quantile(ridge,.98)
  for(let i=0;i<ink.length;i++)
    if(m.visibility[i]>=.5&&m.contact[i]>=.5&&ink[i]>=.01&&hair[i]>=.2*texturePeak)supportedPeaks.push(ink[i])
  const modelPeak=Math.min(quantile(peaks,.98),quantile(supportedPeaks,.98))
  if(modelPeak<.015||texturePeak<.015)throw Error('Insufficient visible hair signal.')
  let lipPixels=0,visible=0,supported=0,total=0,confident=0,strong=0
  for(let y=0;y<m.height;y++)for(let x=0;x<m.width;x++){
    const i=y*m.width+x,j=(y+m.y0)*width+x+m.x0
    if(!m.visibility[i])continue
    const a=clamp((.7*ink[i]+.3*fineInk[i])/modelPeak),b=clamp((.7*hair[i]+.3*fineHair[i])/texturePeak)
    const amount=combine(a,b)*m.contact[i]
    const disagreement=Math.max(0,a-b)*.55+Math.max(0,b-a)*.3
    density[j]=byte(amount)
    confidence[j]=byte(m.visibility[i]*(1-disagreement*m.contact[i]))
    veto[j]=byte(Math.max(a,ink[i]/modelPeak,amount)*m.contact[i])
    if(m.lip[i]){
      lipPixels++
      if(density[j])throw Error('Unexpected lip contamination.')
    }
    if(m.visibility[i]<.5||!m.contact[i])continue
    visible++;total+=density[j]
    if(confidence[j]>=192)confident++
    if(density[j])supported++
    if(density[j]>=128)strong++
  }
  if(!lipPixels||!visible||strong<.001*visible||supported>.8*visible)
    throw Error('Unreliable lower face coverage.')
  const {project,...registration}=reg
  const report={sourceSha256:source.sha256,overlaySha256:overlay.sha256,width,height,
    channels:'Top-left original pixels, +x right and +y down. Linear bytes. 255 is the thickest supported patch on this face. Zero confidence means unknown.',
    method:'Anatomical exclusion and bilateral ridge support for a registered red opacity overlay. No inferred back or opposite view.',
    registration:{...registration,...alignment},calibration:{...m.stats,modelPeak,texturePeak,radiusPx:radius},
    coverage:{visible,confident,supported,strong,mean:total/(255*visible),lipPixels,markedLipPixels:0}}
  return {density,confidence,veto,report}
}
