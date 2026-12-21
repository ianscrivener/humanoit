import * as T from 'three'

const {sin,cos,abs}=Math
const smooth=T.MathUtils.smoothstep

// Work from the solved rest pose in mm. Reserve disjoint UV bands for each tissue.
// Cap rings have negative level, giving even a flat chewing surface area.
// Apply the optical tint to a copy, never to the live editor's vertex data.
export function enamelSample(uv,color,i,tissue,j,x,y,z,fidelity=false){
  const type=tissue[j],level=tissue[j+1],side=tissue[j+2],dist=tissue[j+3]
  let r=color.getX(i),g=color.getY(i),b=color.getZ(i)
  if(type===0){
    const offset=.043*sin(.42*z+.34*x+.21*y)
    const scale=.337*level+.055+.011*sin(x*.51+z*.33)
    uv.setXY(i,.5+.426*side+offset,scale)
    const fringe=smooth(abs(side),.46,.93)
    const core=smooth(level+.014*cos(8.7*side+x*.14),-.017,.213)*(1-.32*fringe)
    const depth=.43+.55*core-.11*fringe
    const neck=1-smooth(dist,.025,1.31)
    const blend=.50*(1-smooth(dist,.05,.67))
    const tint=(edge,body,warm,bounce)=>T.MathUtils.lerp((edge+(body-edge)*depth)*(1+warm*neck),bounce,blend)
    r*=tint(.834,1.045,.016,.87)
    g*=tint(.912,1.003,-.079,.52)
    b*=tint(.987,.969,-.22,.37)
  }else if(type===1){
    uv.setXY(i,.5+.178*Math.atan2(x,z+5),.627+.093*level+.012*sin(x*.42-z*.34))
    const contact=1-smooth(dist,.075,1.07)
    const root=1+.067*(1-side)
    r*=root*(1+.095*contact)
    g*=root*(1+.22*contact)
    b*=root*(1+.18*contact)
  }else if(fidelity){
    // The dark rear wall should never pick up the saliva or central
    // groove when the tongue moves away. Keep its pixels in a dry band.
    const tongue=T.MathUtils.clamp(.87+.0013*z+.0006*y,.774,.912)
    const throat=T.MathUtils.clamp(.977+.0003*z+.0003*y,.951,.991)
    uv.setXY(i,T.MathUtils.clamp(.5+.010*x,.01,.99),T.MathUtils.lerp(tongue,throat,smooth(type,2,2.5)))
  }else{
    uv.setXY(i,.5+.010*x,.869+.00165*z+.0008*y)
  }
  color.setXYZ(i,r,g,b)
}

// The green channel stores glTF roughness. Follow the same incisal
// gradient as the live shader, leaving the other atlas bands alone.
export function abradeEnamel(surface,size,wear){
  if(!wear)return
  for(let y=0;y<size/2;y++){
    const level=(y/size-.055)/.337
    const extra=Math.round(255*.172*wear*(1-smooth(level,.12,.86)))
    if(!extra)break
    const end=4*(y+1)*size
    for(let i=4*y*size+1;i<end;i+=4)surface[i]=Math.min(255,surface[i]+extra)
  }
}

// Portable glTF materials retain the mesh's custom pigments and surface
// texture. Lighting through the lip aperture belongs to the editor only.
export function portableDentition(g,source){
  const {tissue,restPoint,color}=g.attributes
  const finish=g.userData.dental?.finish
  const uv=new T.BufferAttribute(new Float32Array(color.count*2),2)
  for(let i=0;i<color.count;i++){
    enamelSample(uv,color,i,tissue.array,4*i,restPoint.getX(i),restPoint.getY(i),restPoint.getZ(i),!!finish)
  }
  g.setAttribute('uv',uv)
  g.deleteAttribute('tissue');g.deleteAttribute('restPoint');g.deleteAttribute('crownId')
  const size=512
  const maps=[0,1,2].map(()=>new Uint8Array(size*size*4))
  const [base,detail,surface]=maps
  const [gloss,wetness,plaque]=finish??[0,0,0]
  let seed=73
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)-.5
  const h=new Float32Array(size*size)
  const byte=x=>Math.max(0,Math.min(255,Math.round(x)))
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=x+y*size,k=i*4,t=y/size
    const tooth=t<.5
    const warp=1.1*sin(.065*y+.017*x)+2.1*sin(.024*x-.029*y)+sin(.037*y)
    const lines=.37*sin(.21*x+warp)+.32*sin(.099*x+.024*y+.47*warp)
    const patches=sin(.125*y+.049*x+warp)*cos(.083*x+.053*y-warp)
    const ridge=sin(.41*y+.036*x+1.7*patches)
    const noise=random(),pores=random()
    h[i]=tooth?.045*lines+.019*patches+.014*ridge+.018*noise:.16*noise+.068*patches+.035*pores
    // The tongue occupies the upper UV band. Match the editor's moist
    // central groove in millimetres without freezing pose or lamp shadows.
    const throat=finish&&t>.93
    const tongue=finish&&t>.76&&!throat
    const channel=tongue?Math.exp(-(((x/size-.5)*68)**2)):0
    const saliva=tongue?.5+.5*wetness:0
    h[i]*=throat?.08:1-saliva*(.34+.21*channel)
    const pigment=throat?250:tongue?(245+9*noise+5*patches)*(1-.17*channel):
      tooth?247+3*lines+4*patches+5*noise+1.4*ridge:245+19*noise+5*patches
    base[k]=byte(pigment)
    base[k+1]=byte(pigment)
    base[k+2]=byte(pigment+(tooth?1.7*patches:0))
    surface[k]=255
    const level=(t-.055)/.337
    const deposit=tooth?plaque*smooth(level+.11*smooth(abs(x/size-.5),.196,.396),.19,.88):0
    const polish=tooth?gloss:wetness
    const rough=source.roughness-.112*polish+.10*deposit
    const finishRough=rough+(tooth?-.021:-.031)+noise*.056+pores*.059+patches*.012-saliva*(.016+.047*channel)
    const legacyRough=rough+(tooth?-.009:.055)+noise*(tooth?.064:.135)+patches*.022
    surface[k+1]=byte(255*(throat?.55:finish?Math.max(.13,finishRough):legacyRough))
    surface[k+2]=0
    base[k+3]=surface[k+3]=detail[k+3]=255
  }
  abradeEnamel(surface,size,g.userData.dental?.wear)
  for(let i=0;i<h.length;i++){
    if(finish)surface[i*4+1]=Math.min(byte(255*.55),surface[i*4+1])
    const x=i%size,y=Math.floor(i/size)
    const dx=h[x?i-1:i]-h[x<size-1?i+1:i]
    const dy=h[y?i-size:i]-h[y<size-1?i+size:i]
    const d=127.5/Math.hypot(dx,dy,1),k=i*4
    detail[k]=byte(127.5+dx*d);detail[k+1]=byte(127.5+dy*d);detail[k+2]=byte(127.5+d)
  }
  const textures=maps.map((a,i)=>{
    const texture=new T.DataTexture(a,size,size)
    texture.name=['Enamel and gingiva pigment','Dental surface normal','Dental roughness'][i]
    if(!i)texture.colorSpace=T.SRGBColorSpace
    texture.generateMipmaps=true;texture.magFilter=T.LinearFilter;texture.minFilter=T.LinearMipmapLinearFilter
    texture.needsUpdate=true
    return texture
  })
  const [map,normalMap,roughnessMap]=textures
  const mat=new T.MeshStandardMaterial({name:'Enamel and gums',vertexColors:true,side:T.DoubleSide,
    map,normalMap,roughnessMap,metalnessMap:roughnessMap,roughness:1,metalness:0})
  return {mat,dispose(){for(const t of textures)t.dispose();mat.dispose()}}
}
