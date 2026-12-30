import {Vector3} from 'three'
import {luminance} from './alignment.mjs'

// Verify that the expected file actually reached the face half of the
// sampled array texture. The face normal layer is at depth zero, X < 0.5.
export function normalStatus(overrides,state,scatterPass=false){
  const {look,attachments}=state,source=attachments?.mapFaceNormal
  if(!source?.id||look?.textureOverrides!==true||!overrides?.enabled||overrides.pending)
    throw Error('The saved Face normal override is absent or inactive')
  const u=overrides.uniforms,texture=u.customRelief?.value,amount=u.customFace?.value?.y
  const {data,width,height,depth}=texture?.image??{}
  if(!texture?.isDataArrayTexture||!(data instanceof Uint8Array)||!Number.isInteger(height)||height<32||
    width!==2*height||!(depth>=1)||data.length!==width*height*depth*4)
    throw Error('The Face normal atlas did not reach the native renderer')
  const detail=u.customFaceDetail.value,green=u.customGreen.value
  const scatter=u.customFaceScatter?.value??0
  if(!Number.isFinite(scatter)||scatter<0||scatter>1||Math.abs(scatter-(look.mapFaceScatter??0)*.01)>1e-6||
    scatterPass!==(scatter>0))throw Error('The Face normal scattering control did not reach the renderer')
  if(!(amount>0&&amount<=1)||Math.abs(amount-(look.mapFaceStrength??100)/100)>1e-6||
    detail!==1||green!==(look.textureDirectX?-1:1))
    throw Error('Check the Face normal strength, green direction and 100% detail blend')
  let nonflat=0,positive=0
  for(let y=0;y<height;y++)for(let x=0;x<height;x++){
    const j=(y*width+x)*4
    if(Math.abs(data[j]-127.5)>1||Math.abs(data[j+1]-127.5)>1)nonflat++
    if(data[j+2]>127)positive++
  }
  if(!positive)throw Error('The face tile has no forward-facing tangent normals')
  return {id:source.id,width:height,height,amount,detail,scatter,green,depth,nonflat,positive}
}

export function sameReplayInputs(report,packet,ids,cameras,invariant,{allowMapped=false}={}){
  if(report?.diagnosticOnly||!packet?.report||JSON.stringify(packet.report)!==JSON.stringify(report))
    throw Error('Use report.json and lab.packet from the same original calibration')
  if(report.normalBase?.hasMap){
    if(!allowMapped)throw Error('Choose a baseline without an existing Face normal map')
    // Pigment studies can start from the fitted normal. Freeze the entire
    // look, including the atlas attachment, strength and scattering settings.
    if(!ids.look||ids.look!==report.hashes?.look)throw Error('Mapped replay needs the same look input')
  }
  if(report.normalBase?.invariant&&report.normalBase.invariant!==invariant)
    throw Error('The project has other changes besides the normal layer')
  for(const key of ['front','left','geometry'])if(!ids[key]||ids[key]!==report.hashes?.[key])
    throw Error('The fixed-light study needs the same '+key+' input')
  if(!report.settings||report.relights?.length!==2||report.rakingLights?.length!==2||
    !report.profileLight||report.alignment?.length!==2)throw Error('Incomplete lighting or camera calibration')
  for(const [k,name] of ['front','left'].entries()){
    const v=packet[name],camera=cameras[k]
    const match=(camera,record)=>['matrixWorld','projectionMatrix'].every(key=>
      record?.[key]?.length===16&&camera[key].elements.every((n,i)=>Math.abs(n-record[key][i])<=1e-8))
    const pair=report.cameraFit?.[k]
    const valid=report.cameraFit?match(camera,pair?.wizard)&&match(v.camera,pair?.measured):
      match(camera,{matrixWorld:v.camera.matrixWorld.elements,projectionMatrix:v.camera.projectionMatrix.elements})
    if(v.width!==report.dimensions.width||v.height!==report.dimensions.height||!valid)
      throw Error('The fitted camera changed in '+name)
  }
}

function accumulator(){
  let pixels=0,changed=0,same=0,better=0,before=0,after=0,effect=0
  let detail=0,db=0,da=0,normalPixels=0,normalBytes=0
  return {
    add(a,b,c,normal,high){
      pixels++
      const errA=Math.abs(a-c),errB=Math.abs(b-c)
      before+=errA;after+=errB;effect+=Math.abs(a-b)
      if(Math.abs(b-a)>.5)changed++
      if(Math.abs(errA-errB)<=.5)same++
      else if(errB<errA)better++
      normalPixels+=+(normal>=1);normalBytes+=normal
      if(high){detail++;db+=Math.abs(high[0]-high[2]);da+=Math.abs(high[1]-high[2])}
    },
    read(){
      if(!pixels)return {pixels:0}
      return {pixels,changed,better,unchanged:same,worse:pixels-better-same,
        normalPixels,normalMeanByte:normalBytes/pixels,meanLightChange:effect/pixels,
        error:{off:before/pixels,on:after/pixels,improvement:(before-after)/pixels},
        detail:detail?{pixels:detail,off:db/detail,on:da/detail,improvement:(db-da)/detail}:null}
    }
  }
}
const protectedRegions=new Set(['Neck','Throat','Back','Crown','Under chin','Eyes','Lip seam','Left ear','Right ear'])

// Every metric uses a fixed, visible pixel set for off and on. Score high
// frequency contrast separately from the absolute luminance difference.
// Rejected rays are diagnostic only and can never seed a skin transfer.
export function compareNormals(view,mesh,ray,{off,on,normalOff,normalOn},profile){
  const {width:w,height:h,camera,photo,confidence,exclude}=view
  const ids=mesh.regions
  const groups={},px=h/(1000*(camera.top-camera.bottom)),r=Math.max(1,Math.round(1.5*px))
  const corner=new Vector3().fromArray(mesh.positions,3*6135).project(camera)
  const cx=(corner.x+1)*w/2-.5,cy=(1-corner.y)*h/2-.5
  const visible=i=>ray.triangle[i]>=0&&!protectedRegions.has(ids[ray.triangle[i]])&&
    !!ids[ray.triangle[i]]&&ray.facing[ray.triangle[i]]>.26&&photo[4*i+3]===255
  for(let i=0;i<w*h;i++){
    if(!visible(i))continue
    const x=i%w,y=Math.floor(i/w),j=4*i
    const a=luminance(off,i),b=luminance(on,i),c=luminance(photo,i)
    const n=Math.max(Math.abs(normalOff[j]-normalOn[j]),Math.abs(normalOff[j+1]-normalOn[j+1]),
      Math.abs(normalOff[j+2]-normalOn[j+2]))
    let high
    if(x>=r&&x<w-r&&y>=r&&y<h-r&&[i-r,i+r,i-w*r,i+w*r].every(k=>
      visible(k)&&Math.abs(ray.depth[k]-ray.depth[i])<4)){
      high=[off,on,photo].map(p=>luminance(p,i)-.25*(
        luminance(p,i-r)+luminance(p,i+r)+luminance(p,i-w*r)+luminance(p,i+w*r)))
    }
    const add=key=>(groups[key]??=accumulator()).add(a,b,c,n,high)
    add('visible')
    add(ids[ray.triangle[i]])
    if(!exclude[i]&&confidence[i]>=128)add('baselineSupport')
    if(profile&&x>=cx-2*px&&x<=cx+12*px&&y>=cy&&y<=cy+30*px)add('mouthCorner')
  }
  return Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.read()]))
}
