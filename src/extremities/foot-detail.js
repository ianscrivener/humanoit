// Surface controls use the reference mesh as a material coordinate system.
// Distances in these profiles are millimetres on that mesh, independent of pose.
import {toes,toeLabels} from './controls.js'
import {dorsalContours} from './dorsal-contours.js'
import {createToeOcclusion} from './toe-occlusion.js'
import {patchNormals} from '../math/mesh.js'

const toeTone=toes.flatMap((id,i)=>[
  [id+'Lightness',toeLabels[i]+' lightness',0,-50,50],
  [id+'Warmth',toeLabels[i]+' warmth',0,-75,75],
  [id+'PadLightness',toeLabels[i]+' pad lightness',0,-100,100]
])
export const toeToneIds=toeTone.map(([id])=>id)
const toeJoints=toes.map((id,i)=>[id+'JointRelief',toeLabels[i]+' joint relief',0,0,100])
export const toeJointIds=toeJoints.map(([id])=>id)

export const footFields=[
  ['tendon','Extensor tendons',86],['tendonFlex','Tendon response',0],['muscle','Muscle fullness',67],
  ['bone','Bone definition',80],['cushion','Soft tissue depth',0,0,100],['achilles','Achilles tendon',84],
  ['toeExtensors','Tendon reach',0,0,100],['tendonLight','Tendon lightness',0,0,100],['outerSweep','Outer ridge',0],
  ['lateralChannel','Outer ankle channel',0,0,100],
  ['tipSmoothness','Toe tip smoothing',0,0,100],
  ['fineRelief','Fine tendon relief',0],['crestLight','Light through raised skin',0,0,100],
  ['ankleHollow','Ankle hollow',0,0,100],['ankleRidge','Ankle ridge',0,0,100],
  ['medialWarmth','Inner instep warmth',0,-100,100],['outerFlush','Outer forefoot warmth',0,-100,100],
  ['veins','Dorsal veins',65],['width','Vein width',93,40,160],
  ['trunk','Trunk offset',0,-14,14,'mm'],['arch','Branch junction',0,-18,18,'mm'],
  ['trunkSlant','Vein slant',0,-9,9,'mm'],['branchRelief','Shallow branches',0,0,100],
  ['pattern','Vein layout',0,0,100],['branches','Fine branches',100],
  ['veinRelief','Vein relief',100],['veinColor','Vein color',100],
  ['lightness','Foot lightness',0,-100,100],['saturation','Foot saturation',0,-100,100],
  ['toneHeight','Tone blend height',200,130,200,'mm'],
  ['warmth','Toe and heel warmth',78],['tipWarmth','Toe tips',0,-100,100],
  ['knuckleWarmth','Toe knuckles',0,-100,100],['cuticleWarmth','Nail folds',0,-100,100],['soleWarmth','Sole warmth',0,-100,100],
  ['nailOcclusion','Nail fold occlusion',0,0,100],['toeOcclusion','Shadows between toes',0,0,100],
  ['toeShadowRange','Toe shadow reach',10.5,4,10.5,'mm'],
  ['studySkin','Fitted complexion',0,0,100],['pigment','Pigment variation',77],['matte','Matte finish',0,0,100],
  ['toeMatte','Matte toes',0,0,100],['rose','Rosy instep',0,-100,100],
  ['wrinkles','Flexion lines',88],['roughness','Local roughness',64],
  ...toeTone,...toeJoints,
  ['pressure','Pressure response',82],['recovery','Recovery time',.72,.1,3,'s']
].map(([id,label,value,min=0,max=150,unit='%'])=>({id,label,value,min,max,unit,step:unit==='s'?.01:id==='toeShadowRange'?.5:1}))
const preset=Object.fromEntries(footFields.map(f=>[f.id,f.value]))
export const sourceFootDetail={left:{...preset,trunk:-3,arch:3},right:{...preset,trunk:3,arch:-4,veins:58}}

// Apply the extra tissue cover to both geometric relief and the finer
// shader slopes. The artist's independent cushion setting remains intact.
// An explicit side value of zero overrides a shared fat adjustment.
export function coveredFootDetail(settings,digits){
  if(!settings||!digits)return settings
  let result=settings
  for(const side of ['left','right']){
    const source=settings[side]
    const value=digits[side]?.footFat??digits.footFat??0
    if(!source||!Number.isFinite(value)||!value)continue
    const fat=Math.max(-1,Math.min(1,value*.01))
    const base=source.cushion??0
    const cushion=fat<0?base*(1+fat):base+fat*(100-base)
    if(cushion===base)continue
    if(result===settings)result={...settings}
    result[side]={...source,cushion}
  }
  return result
}

export function checkedFootDetail(input){
  const result={}
  for(const side of ['left','right']){
    const d=input?.[side]
    if(!d||typeof d!=='object'||Array.isArray(d))continue
    result[side]=Object.fromEntries(footFields.map(({id,min,max})=>[id,
      Number.isFinite(d[id])?Math.min(max,Math.max(min,d[id])):sourceFootDetail[side][id]]))
  }
  return result
}
const clamp=x=>Math.min(1,Math.max(0,x))
const fade=(x,a,b)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
const bell=x=>Math.exp(-x*x)
function distance(p,i,j){
  const x=p[i]-p[j],y=p[i+1]-p[j+1],z=p[i+2]-p[j+2]
  return Math.sqrt(x*x+y*y+z*z)
}
// The extensor slips rise through the soft tissue at different depths.
// Keep their broad shoulders below the skin instead of carving gutters.
const rays=[
  // head x, z, start of visible relief, half-width, prominence
  [137,152,47,6.7,1.19],[157,145,64,5.2,.91],[176,135,71,5.6,.77],
  [191,124,58,6.3,.52],[203,111,66,6.6,.39]
]
function profile(x,y,z,d,tendons,i){
  const volume=(a,b,c,u,v,w)=>bell((x-a)/u)*bell((y-b)/v)*bell((z-c)/w)
  const dorsal=fade(y,Math.max(9,68-.45*z),Math.max(19,84-.45*z))*fade(z,31,55)
  // A projecting tip and a softer rim delineate each ankle from the heel.
  // The lateral malleolus sits lower and extends down the outer wall.
  const lateral=volume(158,58,4,20,15,16)
  const medial=volume(100,76,9,19,15,17)
  const malleoli=medial+lateral
  const hollows=volume(157,41,10,20,11,16)+volume(154,54,-16,16,17,12)
  const ridge=volume(153,79,-1,18,24,10)
  const heel=volume(131,20,-36,36,22,23)
  let ridgeHeight=0,bone=4.6*malleoli+1.1*ridge-1.3*hollows+volume(108,48,65,14,18,21),joints=0
  const extension=.01*d.toeExtensors
  let tips=0,knuckles=0
  const routes=[]
  // A thicker dorsal layer spreads the impression of each tendon over
  // more skin and softens the bony landmarks beneath it.
  const cover=.01*d.cushion
  const spread=1+.65*cover
  for(let k=0;k<rays.length;k++){
    const [a,c,start,width,height]=rays[k],t=clamp((z-38)/(c-38))
    const dx=x-((119+k*6)*(1-t)+a*t+3*Math.sin(t*3.14))
    const above=fade(y,Math.max(10,65-.43*z),Math.max(20,85-.43*z))
    const peak=volume(a,27,c,10,15,14)
    joints+=peak+volume(a+3,17,c+25,9,9,8)
    // Narrow the color masks progressively along the forefoot arc.
    // Both landmarks stay in material space as lengths and pose change.
    const reach=55-4.5*k
    if(d.tipWarmth)tips=Math.max(tips,volume(a+4,10,c+reach,k?11:16,16,k?9:13))
    if(d.knuckleWarmth)knuckles=Math.max(knuckles,.8*peak,volume(a+3,21,c+.55*reach,k?10:14,10,9))
    if(tendons&&d.tendonFlex&&d.tendon){
      const tendon=tendons[k]
      const near=volume(a-4,37,c-22,5,5,6),far=volume(a+3,21,c+22,5,5,6)
      if(near>.001)tendon.near.push({i,weight:near})
      if(far>.001)tendon.far.push({i,weight:far})
      const weight=(1-extension)*bell(dx/6)*above*fade(z,32,65)*fade(z,c+24,c-10)
      if(weight>.001)routes.push({tendon,weight})
    }
    bone+=1.36*peak+.48*bell(dx/10)*above*bell((z-c+22)/21)
    ridgeHeight+=height*bell(dx/(width*spread))*above*fade(z,start,start+36)*fade(z,c+14,c-17)
  }
  const muscle=1.9*volume(174,52,68,15,16,29)+1.3*volume(110,22,91,13,18,47)
  const achilles=fade(z,-27,-41)*bell((y-104)/65)*(1.95*bell((x-128)/10)-.63*bell((Math.abs(x-128)-13)/7))
  const mask=fade(y,200,153)
  // Avoid pushing opposing toe webs through each other. Keep relief on
  // the raised instep, ankle and dorsal knuckles. Color stays continuous.
  const clearance=1-fade(z+.38*(x-146),83,111)*(1-fade(y,23,36))
  const relief=.01*mask*clearance*(bone*d.bone*(1-.49*cover)+muscle*d.muscle+achilles*d.achilles*(1-.26*cover))
  const sole=fade(y,18,3)*fade(z,151-.36*(x-146),121-.36*(x-146))
  const tint=.01*(d.tipWarmth*tips+d.knuckleWarmth*knuckles+d.soleWarmth*sole)
  const warmth=tint+.01*d.warmth*(.49*joints+.71*heel+.69*malleoli+.53*fade(z,127-.36*(x-146),178-.36*(x-146))+
    .42*volume(160,5,120,56,13,32))
  if(!tendons)return {warmth}
  const legacy=clearance*ridgeHeight*(1-.62*cover)
  const extended=d.toeExtensors||d.outerSweep||d.lateralChannel||d.ankleHollow||d.ankleRidge||d.medialWarmth||d.outerFlush
  const band=extended&&z<190?dorsalContours(x,y,z,d,routes,tendons):null
  const tendon=(legacy*(1-extension)+(band?.tendon??0)*extension)*d.tendon*.01
  return {relief:relief+(band?.relief??0),outer:band?.outer??0,tendon,warmth:warmth+(band?.warmth??0),mask,dorsal,routes}
}

// Track the change in length across the dorsal surface of each knuckle.
// A longer baseline rejects noise and local wrinkles around the pivot.
// The weighted endpoints are fitted once and travel with the posed mesh.
function tendonSpan(tendon,positions){
  let x=0,y=0,z=0
  for(const {i,weight} of tendon.samples){
    x+=weight*positions[i]
    y+=weight*positions[i+1]
    z+=weight*positions[i+2]
  }
  return Math.hypot(x,y,z)
}
function fitTendon(tendon,rest){
  for(const patch of [tendon.near,tendon.far]){
    const total=patch.reduce((s,p)=>s+p.weight,0)
    if(!total)return
    for(const p of patch)p.weight*=(patch===tendon.near?-1:1)/total
  }
  tendon.samples=tendon.near.concat(tendon.far)
  tendon.rest=tendonSpan(tendon,rest)
}

// Track forefoot bend over a longer baseline than one mesh edge. This
// catches compression concentrated on one side of a toe-base articulation.
function forefoot(ref,side){
  const samples=[[130,25,-20],[165,16,133],[175,13,183]].map(([x,y,z])=>{
    const ids=[]
    for(let i=0;i<ref.length;i+=3){
      if(ref[i]*side<0||ref[i+1]>.075)continue
      const r=(1000*ref[i]*side-x)**2+(1000*ref[i+1]-y)**2+(1000*ref[i+2]-z)**2
      ids.push({i,r})
    }
    return ids.sort((a,b)=>a.r-b.r).slice(0,50)
  })
  const centers=new Float32Array(9)
  return positions=>{
    centers.fill(0)
    for(let k=0;k<3;k++)for(const {i} of samples[k]){
      for(let j=0;j<3;j++)centers[k*3+j]+=positions[i+j]/samples[k].length
    }
    const u=distance(centers,0,3),v=distance(centers,3,6),w=distance(centers,0,6)
    const cosine=(w*w-u*u-v*v)/Math.max(.000001,2*u*v)
    return fade(cosine,.936,.747)
  }
}

// Sum the influences of the whole toe, including helper joints. Keeping
// the blend on the welded skin makes it follow a turned tip and taper
// continuously through a web, even where the neighbouring toe touches it.
function digitTones({anchor,jointNames,offsets,jointIds,weights},d){
  if(!d||!weights||!jointNames||!offsets||!jointIds||!toeToneIds.some(key=>d[key]))return null
  const light=[],warm=[],pads=[]
  for(const name of jointNames){
    const id=name.split('_')[0]
    light.push(.01*(d[id+'Lightness']??0))
    warm.push(.01*(d[id+'Warmth']??0))
    const k=toes.indexOf(id)
    // Pad color rolls under the tip. Use the same rest landmarks as
    // tip warmth, so extending or lifting a toe cannot slide the tint.
    pads.push(k>=0&&d[id+'PadLightness']?{tip:rays[k][1]+55-4.5*k,gain:.01*d[id+'PadLightness']}:null)
  }
  return i=>{
    let lift=0,flush=0,pad=0
    for(let j=offsets[i];j<offsets[i+1];j++){
      lift+=weights[j]*light[jointIds[j]]
      flush+=weights[j]*warm[jointIds[j]]
      const p=pads[jointIds[j]]
      if(p)pad+=weights[j]*p.gain*fade(anchor[3*i+2]*1000,p.tip-21,p.tip-3)
    }
    return {lift,flush,pad:pad*fade(anchor[3*i+1]*1000,21,9)}
  }
}

export function createFootDetail({body,mesh,rest=body.anchor,settings=sourceFootDetail}){
  const sides=checkedFootDetail(settings),ref=body.anchor
  const {footField,footVein,footRelief,footStyle}=mesh.geometry.attributes
  const routes=()=>rays.map(()=>({near:[],far:[],drive:0}))
  const leftRoutes=routes(),rightRoutes=routes()
  const field=footField.array,veins=footVein.array
  const leftTone=digitTones(body,sides.left),rightTone=digitTones(body,sides.right)
  const points=[],beds=[],active=new Uint8Array(ref.length/3),neighbours=new Map()
  for(let i=0;i<active.length;i++){
    const j=3*i,x=ref[j]*1000,y=ref[j+1]*1000,z=ref[j+2]*1000,d=sides[x>0?'left':'right']
    if(!d||y>200)continue
    const tone=(x>0?leftTone:rightTone)?.(i)
    // The separate plate is narrower than the original nail mask.
    // Continue the surrounding complexion beneath the living fold,
    // keeping those vertices out of the displacement and vessel passes.
    if(body.nailMask?.[i]){
      if(z>100&&(d.nailOcclusion||tone?.pad)){
        const mask=clamp(body.nailMask[i])
        // A fractional mask can extend several millimetres onto the pad.
        // Keep that skin continuous with the rest of the tip. Only the
        // plate itself should hide the skin below the nail bed.
        const skin=mask<1?profile(Math.abs(x),y,z,d,null,j).warmth:0
        beds.push({k:4*i,side:x>0?'left':'right',d,mask,tone,skin})
      }
      continue
    }
    const p=profile(Math.abs(x),y,z,d,x>0?leftRoutes:rightRoutes,j)
    // The marginal paths sit below the tendon band. Keep the underside,
    // heel and webs out of this material chart, even at full slider travel.
    const chart=z-.47*(y-40)
    const margin=fade(y,Math.max(9,57-.48*chart),Math.max(23,74-.48*chart))
    const vessel=.01*d.veins*margin*fade(z,2,29)*fade(chart,172,148)*fade(y,150,104)
    p.warmth+=tone?.flush??0
    // Blend back into the body tone independently of the structural
    // relief. Height is measured above the neutral sole in millimetres.
    p.toneMask=fade(y,d.toneHeight,d.toneHeight-47)
    p.lightness=d.lightness*.01+(tone?tone.lift+tone.pad:0)
    points.push({...p,d,i,j,vessel,load:0,links:[],shift:0})
    active[i]=1
    neighbours.set(i,new Set())
    veins.set([d.trunk,d.arch,d.width*.01,vessel],4*i)
    footStyle?.array.set([d.pattern*.01,d.branches*.01,d.veinRelief*.01*(1-.007*d.cushion),d.veinColor*.01*(1-.003*d.cushion)],4*i)
  }
  footVein.needsUpdate=true
  if(footStyle)footStyle.needsUpdate=true
  // Compute normals and strain only on triangles touching the region. Capture
  // uses the original welded vertex IDs even when the draw index is cropped.
  const triangles=[]
  const tri=body.triangles
  for(let k=0;k<tri.length;k+=3){
    const a=tri[k],b=tri[k+1],c=tri[k+2]
    if(!active[a]&&!active[b]&&!active[c])continue
    triangles.push(a,b,c)
    neighbours.get(a)?.add(b).add(c)
    neighbours.get(b)?.add(c).add(a)
    neighbours.get(c)?.add(a).add(b)
  }
  for(const p of points)for(const n of neighbours.get(p.i)){
    const length=distance(rest,p.j,3*n)
    if(length>.0002)p.links.push({j:3*n,length})
    // Track the skin immediately around this bed, even after a toe
    // length or rotation edit. No stripe across adjacent digits.
    if(body.nailMask?.[n])p.rim=Math.max(p.rim??0,1-fade(length,.001,.007))
  }
  const tendons=leftRoutes.concat(rightRoutes)
  for(const tendon of tendons)fitTendon(tendon,rest)
  const left=forefoot(ref,1),right=forefoot(ref,-1)
  const normal=new Float32Array(ref.length)
  function cornerOffsets(indices,seen){
    const offsets=[]
    for(const i of indices)if(!seen[i]){
      seen[i]=1
      offsets.push(3*i)
    }
    return Uint32Array.from(offsets)
  }
  const ring=new Uint8Array(active.length)
  const affected=cornerOffsets(triangles,ring)
  // Extended tendon paths may reach the dorsal toe caps. At their
  // roots, opposing web walls can be separated by less than a single
  // mesh edge. Fade extension on the sides and underside in bind space.
  const feet=Object.values(sides)
  if(feet.some(d=>d.toeExtensors||d.outerSweep)){
    patchNormals(ref,triangles,affected,normal)
    for(const p of points){
      if(!p.d.toeExtensors&&!p.d.outerSweep)continue
      const {j}=p
      const arc=ref[j+2]+.38*(Math.abs(ref[j])-.146)
      const web=fade(arc,.113,.142)*fade(ref[j+1],.033,.021)
      if(!web)continue
      // Both walls of the narrow fifth web can face upward in bind.
      // Fade the ridge and tendon together below the dorsal shoulder.
      const crease=fade(Math.abs(Math.abs(ref[j])-.197),.007,.002)
        *fade(arc,.160,.153)*fade(ref[j+1],.022,.014)
      const weight=1-web*(1-fade(normal[j+1],.38,.86)*(1-crease))
      p.tendon*=weight
      p.relief-=(1-weight)*p.outer
      p.outer*=weight
    }
  }
  // A displaced point also changes the normals of its immediate neighbours.
  // Include all incident faces in their original order, even across the edge.
  let faces,corners
  function shade(positions,source,out){
    if(!faces){
      const list=[]
      for(let k=0;k<tri.length;k+=3){
        const a=tri[k],b=tri[k+1],c=tri[k+2]
        if(ring[a]||ring[b]||ring[c])list.push(a,b,c)
      }
      corners=cornerOffsets(list,new Uint8Array(active.length))
      faces=Uint32Array.from(list)
    }
    patchNormals(positions,faces,corners,normal)
    out.set(source)
    for(const k of affected){
      out[k]=normal[k];out[k+1]=normal[k+1];out[k+2]=normal[k+2]
    }
  }
  // Only build the proximity index on opted-in feet. The third shade
  // channel is transient. Leave the two baked visibility channels intact.
  const {shade:visibility}=mesh.geometry.attributes
  let occlude,shadow
  if(visibility?.itemSize>=3&&(sides.left?.toeOcclusion||sides.right?.toeOcclusion)){
    const enabled=new Uint8Array(active.length)
    for(const {i,d} of points)if(d.toeOcclusion)enabled[i]=1
    occlude=createToeOcclusion(body,enabled,sides)
    shadow=new Float32Array(active.length)
  }
  function toeShadows(positions){
    if(!occlude)return
    if(positions){
      patchNormals(positions,triangles,affected,normal)
      occlude(positions,normal,shadow)
    }
    for(const {i,d} of points)visibility.array[visibility.itemSize*i+2]=positions?shadow[i]*.01*d.toeOcclusion:0
    visibility.needsUpdate=true
  }
  let lastTime
  function update({positions,pressure,time=0,covered=false,digits,seatMask}){
    // Input must be the fresh posed mesh, before this layer's displacement.
    patchNormals(positions,triangles,affected,normal)
    const lBend=left(positions),rBend=right(positions)
    const dt=time-lastTime
    lastTime=time
    // The recovery factor is shared by every sample on the same foot.
    for(const d of feet)d.decay=dt>=0&&dt<.25?Math.exp(-dt/d.recovery):0
    for(const tendon of tendons){
      if(!tendon.rest)continue
      const extension=1-tendonSpan(tendon,positions)/tendon.rest
      tendon.drive=.74*fade(extension,.005,.115)-.39*fade(extension,-.005,-.055)
    }
    // Measure all strain before any relief moves neighbouring vertices.
    for(const p of points){
      const {i,j,d,links,mask}=p
      let strain=0
      for(const e of links)strain+=distance(positions,j,e.j)/e.length-1
      strain/=links.length||1
      let response=0,weight=0
      for(const m of p.routes){
        response+=m.weight*m.tendon.drive
        weight+=m.weight
      }
      const gain=1+.01*d.tendonFlex*response/Math.max(1,weight)
      const tension=fade(strain,-.05,.11),compression=fade(strain,.01,-.15)
      const floor=positions[j+1]
      const contact=clamp(pressure?.[i]??fade(floor,.004,.0004))
      // Recover exponentially after unloading. Seeking resets history.
      p.load=Math.max(contact,p.load*d.decay)
      // Stable routes are fixed to the reference skin. Local stretch changes
      // prominence, and briefly compressed sites refill after unloading.
      veins[i*4+3]=p.vessel*(.91+.16*tension-.15*compression)*(1-contact)*(1-.39*(p.load-contact))
      const flush=(p.load-contact)*.62-contact*1.42
      field[i*4]=p.warmth+flush*d.pressure*.01+(p.rim??0)*d.cuticleWarmth*.01
      field[i*4+1]=d.pigment*.01*mask
      field[i*4+2]=d.wrinkles*.01*mask*(.38+compression*1.15+contact*.45)
      field[i*4+3]=d.roughness*.01*mask
      footRelief.array[i*4]=p.dorsal*d.tendon*.01*(.61+tension)*gain*(1-.0062*d.cushion)
      footRelief.array[i*4+1]=(ref[j]>0?lBend:rBend)*d.wrinkles*.01*(.93+.38*compression)
      const rise=p.tendon*(.62+1.15*tension)*gain
      // Lighten only skin lifted by the underlying tendon. Use the same
      // deformation as the mesh, including cover, loading and joint strain.
      const exposed=fade(floor,.001,.008)*(1-contact)*(1-(seatMask?.[i]??0))
      const crest=(rise+.60*p.outer)*exposed*(covered?.28:1)
      const lift=.006*d.tendonLight*crest/(1.35+crest)
      footRelief.array[i*4+2]=p.lightness*p.toneMask+lift*mask
      footRelief.array[i*4+3]=d.saturation*.01*p.toneMask
      const mm=p.relief+rise
      p.shift=Math.min(covered?.28:3,Math.max(-1.6,mm))*.001*exposed
    }
    for(const {j,shift} of points){
      positions[j]+=shift*normal[j]
      positions[j+1]+=shift*normal[j+1]
      positions[j+2]+=shift*normal[j+2]
    }
    toeShadows(covered?null:positions)
    for(const {k,side,d,mask,tone,skin} of beds){
      const controls=digits?.[side]
      const raised=!covered&&(controls?.toePlates??digits?.toePlates)
      const fold=controls?.toePlateFold??digits?.toePlateFold??0
      const base=raised?fade(fold,-100,-50):0
      const pad=base*(1-mask),bed=base*mask*.01*d.nailOcclusion
      const blend=pad+bed
      field[k]=pad*skin+bed*.01*(.38*d.tipWarmth+.72*d.cuticleWarmth)+blend*(tone?.flush??0)
      field[k+1]=blend*.01*d.pigment
      field[k+3]=blend*.01*d.roughness
      footRelief.array[k+2]=blend?blend*(.01*d.lightness+(tone?.lift??0))+pad*(tone?.pad??0)-.28*bed:0
      footRelief.array[k+3]=blend*.01*d.saturation
    }
    footVein.needsUpdate=footRelief.needsUpdate=footField.needsUpdate=true
  }
  function dispose(){
    toeShadows(null)
    for(const {k} of beds){
      footRelief.array.fill(0,k,k+4)
      field.fill(0,k,k+4)
    }
    for(const {i} of points){
      footRelief.array.fill(0,4*i,4*i+4)
      field.fill(0,4*i,4*i+4);veins.fill(0,4*i,4*i+4)
      footStyle?.array.fill(0,4*i,4*i+4)
    }
    footRelief.needsUpdate=footField.needsUpdate=footVein.needsUpdate=true
    if(footStyle)footStyle.needsUpdate=true
  }
  function sameRest(next=body.anchor){
    // All strain edges and tendon samples belong to this fixed patch.
    // A new head or hand allocates a new rest array with identical feet.
    for(const j of affected){
      if(rest[j]!==next[j]||rest[j+1]!==next[j+1]||rest[j+2]!==next[j+2])return false
    }
    return true
  }
  return {update,shade,dispose,sameRest}
}
