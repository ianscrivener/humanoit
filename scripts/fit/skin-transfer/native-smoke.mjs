// Disposable built-in template, analytic pigment, known cameras and lights.
// No imported project, user images, external packet or filesystem output.
import {reviewFrame} from '../../../src/automation/review-capture.js'
import {packFaceMap,mapSize as N} from '../../../src/skin/face-map.js'
import {nativeScene} from '../render-lab/native.mjs'
import {hashes,savePacket} from '../render-lab/packet.mjs'
import {study} from './study.mjs'
import {saveAsset} from '../../../src/app/storage.js'
import {linearPng} from '../../../src/platform/linear-png.js'
import {normalStatus} from '../render-lab/normal-score.mjs'

const size={width:512,height:576}
function fixture(){
  const marks=[[35,-20],[45,-17],[48,-26],[39,-11]],bytes=new Uint8Array(3*N*N)
  for(let i=0;i<N*N;i++){
    const x=(i%N+.5)*180/N-90,y=(Math.floor(i/N)+.5)*180/N-100
    const amount=Math.max(...marks.map(([a,b])=>Math.exp(-((x-a)**2+(y-b)**2)/3.5)))
    bytes[3*i]=Math.round(36*amount)
    bytes[3*i+1]=128+Math.round(42*amount)
  }
  return packFaceMap(bytes)
}

export async function selfTest(current){
  if(!import.meta.env?.DEV||!['127.0.0.1','localhost','[::1]'].includes(location.hostname)||
     new URL(location.href).searchParams.get('qa')!=='1'||current.s.head?.wrap)
    throw Error('Use the empty QA editor template for the synthetic study.')
  // Only this disposable profile receives a procedurally generated normal.
  // Neither the project nor any of the wizard photographs are used here.
  const width=128,normal=new Uint8Array(3*width*width)
  for(let i=0;i<width*width;i++){
    const u=.07*Math.sin(.34*(i%width)),v=.06*Math.cos(.23*Math.floor(i/width))
    normal.set([u,v,Math.sqrt(1-u*u-v*v)].map(q=>Math.round((1+q)*127.5)),3*i)
  }
  const meta=await saveAsset(linearPng(normal,width,width,3),'synthetic.png',{width,height:width})
  const look={...current.s.look,skinSource:'studio',shade:'studio',renderStyle:'realistic',
    skinMapDepth:105,skinMapRed:80,skinMapWarm:50,faceMap:null,
    textureOverrides:true,mapFaceStrength:100,mapFaceDetail:100,mapFaceScatter:85}
  const ctx={...current,s:{...current.s,look,attachments:{mapFaceNormal:meta}}}
  const frame=reviewFrame(ctx,'head')
  const base=await nativeScene(ctx,frame)
  const settings={...base.origin},cameras=base.cameras.map((v,k)=>{
    const camera=v.clone()
    const offset=k?.005:-.003
    camera.left+=offset;camera.right+=offset
    camera.top+=.001;camera.bottom+=.001
    camera.updateProjectionMatrix()
    return camera
  })
  let render,bare,photo,normalCheck
  try{
    normalCheck=normalStatus(base.overrides,ctx.s,base.scatterPass)
    render=base.draw(settings,size,{cameras})
    bare=base.draw(settings,size,{withoutGroom:true,cameras})
  }finally{base.dispose()}
  const target=await nativeScene({...ctx,s:{...ctx.s,look:{...look,faceMap:fixture()}}},frame)
  try{photo=target.draw(settings,size,{cameras})}
  finally{target.dispose()}
  async function sample(k){
    const {width,height}=size,g=new OffscreenCanvas(width,height).getContext('2d')
    g.putImageData(new ImageData(photo[k],width,height),0,0)
    return {blob:await g.canvas.convertToBlob(),view:{...size,camera:cameras[k],photo:photo[k],
      render:render[k],bare:bare[k],confidence:new Uint8Array(width*height).fill(255),exclude:new Uint8Array(width*height)}}
  }
  // The sole difference between the two renders is the known mark field.
  // Test the downstream transfer independently of the lab's light fitting.
  const a=await sample(0),b=await sample(1)
  const ids=await hashes(ctx,frame,a.blob,b.blob)
  const relights=[-24,24].map(lightAngle=>({...settings,lightAngle}))
  const gates={geometry:true,alignment:true,lighting:true,shadow:true,shader:true,sss:true,materials:true}
  const packet=await savePacket({front:a.view,left:b.view,report:{hashes:ids,settings,relights,ready:true,gates}})
  const {report,candidate}=await study(ctx,{front:a.blob,side:b.blob,packet,propose:true})
  if(!report.validation?.pass||!candidate)throw Error('Synthetic pigment recovery failed: '+JSON.stringify(report.validation??report.atlas))
  return {normal:normalCheck,atlas:report.atlas,proposal:report.proposal,validation:report.validation}
}
