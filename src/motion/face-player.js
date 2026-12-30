import {HEAD,LEFT,RIGHT,LIDS} from '../head/archive.js'
import {headLandmarks} from '../epic/head-landmarks.js'
import {headFrame} from '../head/projection.js'
import {previewAttachments} from '../head/weld.js'

// Clip playback and eye motion use the same fitted skin and attachment
// transforms. A standalone Face Studio fit already lives in its rest frame.
export function facePlayer(b,m,settings,bodyMoves=false){
  const head=b.head,base=m.head
  if(!head||!base?.raw?.length||!head.previewPose)return null
  const deform=head.previewPose(base.faceFidelity===true?{...settings,faceFidelity:true}:settings)
  const first=deform(base.raw),vertices=first.slice()
  const offsets=[['anchor',0],['teeth',HEAD],['eyeLeft',LEFT],['eyeRight',RIGHT],['lashes',LIDS]]
  const frames=[0,1].map(()=>{
    const frame={...base}
    for(const [name] of offsets)frame[name]=base[name].slice()
    return frame
  })
  let index=0
  // Use the same head alignment as the sculpt fitter. Native preset seam
  // corrections belong to the identity and must survive every expression.
  const source=bodyMoves?m.restPositions:m.positions
  const rest=m.rest??m
  const transform=rest.headProjection||headFrame(m.restPositions,headLandmarks).multiply(headFrame(b.anchor,headLandmarks).invert()).elements
  const palette=!bodyMoves&&m.skinMatrices
  const {offsets:starts,jointIds,weights}=m.skin??{}
  const posed=source.slice()
  const detached=rest.attachmentTransform
  // A still A-pose may be grounded without a skin palette. Its vertical
  // translation is outside the reference attachment frame too.
  const unposed=detached&&!bodyMoves?new Float32Array(HEAD*3):posed
  return function apply(raw,seal){
    const frame=frames[index^=1]
    frame.raw=raw
    deform(raw,vertices,seal)
    for(const [key,offset] of offsets){
      if(detached&&offset>0&&offset<LIDS)continue
      const out=frame[key],ref=base[key]
      for(let i=0,j=3*offset;i<out.length;i++,j++)out[i]=ref[i]+(vertices[j]-first[j])
    }
    const f=transform
    for(let j=0;j<HEAD*3;j+=3){
      const x=vertices[j]-first[j],y=vertices[j+1]-first[j+1],z=vertices[j+2]-first[j+2]
      const a=f[0]*x+f[4]*y+f[8]*z,b=f[1]*x+f[5]*y+f[9]*z,c=f[2]*x+f[6]*y+f[10]*z
      if(unposed!==posed){
        unposed[j]=m.restPositions[j]+a;unposed[j+1]=m.restPositions[j+1]+b;unposed[j+2]=m.restPositions[j+2]+c
      }
      if(palette){
        let dx=0,dy=0,dz=0
        for(let t=starts[j/3];t<starts[j/3+1];t++){
          const k=jointIds[t]*12,w=weights[t]
          dx+=w*(palette[k]*a+palette[k+1]*b+palette[k+2]*c)
          dy+=w*(palette[k+4]*a+palette[k+5]*b+palette[k+6]*c)
          dz+=w*(palette[k+8]*a+palette[k+9]*b+palette[k+10]*c)
        }
        posed[j]=source[j]+dx;posed[j+1]=source[j+1]+dy;posed[j+2]=source[j+2]+dz
      }else{
        posed[j]=source[j]+a;posed[j+1]=source[j+1]+b;posed[j+2]=source[j+2]+c
      }
    }
    if(detached)previewAttachments(rest,frame,unposed,first,vertices)
    return {positions:posed,head:frame}
  }
}
