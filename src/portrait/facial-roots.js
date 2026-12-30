import {fittedSites} from './beard-sites.js'
import {strandLengths} from './strand-lengths.js'
import {Vector3} from 'three'
import {random,sat,smooth,bell,lerp} from './surface.js'
import {beardZones} from './fidelity-settings.js'
import {lipBounds} from './pigment.js'
import {createGroomSampler,createSpatialGroom} from './face-groom.js'
import {samplePhoto} from './photo-field.js'

// A coarse clump carries its own coverage, lay and length, with smaller
// variations inside. Use the same coordinates around the jaw and below it.
function noise(x,y){
  const i=Math.floor(x),j=Math.floor(y)
  function value(u,v){
    let h=Math.imul(u,73856093)^Math.imul(v,19349663)
    h=Math.imul(h^(h>>>16),0x7feb352d)
    return (h^(h>>>15))/2147483648
  }
  const t=smooth(0,1,x-i)
  return lerp(lerp(value(i,j),value(i+1,j),t),lerp(value(i,j+1),value(i+1,j+1),t),smooth(0,1,y-j))
}

// Millimetres on the welded neutral template. Positive x on either side
// means away from the midline. Use the lip loops as a hard exclusion even
// if a photo or brush stroke would otherwise extend the growth field.
function zone(anchor,position,fuzz,extended){
  const x=Math.abs(position.x)*1000,y=position.y*1000-1600,z=position.z*1000
  // Only photo fits use the extra skin below the welded neutral earlobe.
  // The lip and inner-mouth exclusions still apply. Legacy IDs never move.
  const back=extended&&!fuzz&&x>38&&y<anchor[22672*3+1]*1000-1602&&z<33&&z>8&&y>-121
  if(x>77||y< -146||y>82||z<26&&!back)return
  // Exclude the oral cavity. Behind the chin the skin curves under the
  // mandible, so a fixed frontal depth gate would cut a line at the rim.
  const throat=smooth(-84,-107,y)
  const turn=Math.max(throat,smooth(25,44,x)*smooth(-54,-83,y))
  const inner=lerp(Math.max(26,97-.014*x*x),26,turn)
  if(z<inner&&!back)return
  const [top,bottom]=x<28?lipBounds(anchor,x):[-62,-65]
  if(x<28&&(y>bottom-1&&y<top+1||!Number.isFinite(top+bottom)))return
  const side=Math.sign(position.x)||1
  const edge=back?1:smooth(76,66,x)*smooth(32,53,z)*smooth(inner,inner+8,z)
  const cheek=smooth(18,43,x)
  if(fuzz){
    const eyes=smooth(12,22,Math.abs(y-12))*smooth(8,17,x)
    const orbit=Math.max(eyes,smooth(47,60,x),smooth(19,6,x))
    const nose=1-smooth(28,14,x)*smooth(4,-14,y)*smooth(-48,-36,y)
    const cover=edge*orbit*nose*smooth(79,55,y)*smooth(-118,-95,y)*(.48+.52*cheek)
    return {layer:'fuzz',cover,side,sweep:.58-.86*cheek,lift:.14,patch:0,cheek}
  }
  const s=side*76*Math.atan2(x,z-24),t=y+throat*Math.min(0,z-95)*.65
  const region=noise(s*.067,t*.071),lock=noise(s*.196+3.7,t*.177),tip=noise(s*.51,t*.49)
  const clump=.62*region+.53*lock+.38*tip
  const lay=.5*noise(s*.12,t*.14)+.48*noise(s*.35,t*.31)
  const border=-39+Math.max(0,x-37)*1.11+6*region+4*lock
  const neck=smooth(-124+.19*x,-111+.22*x,y+3*clump)
  const mask=edge*smooth(border+3,border-18,y)*neck*(1+.68*clump)
  if(y>top&&x<29){
    // The upper lip spans only a few millimetres. Give it its own
    // envelope, independent of the diagonal cheek line at each corner.
    const above=smooth(top+.5,top+2.6,y)*smooth(-40,-45,y-1.2*lock+2.2*bell(x/5))
    const cover=1.45*edge*above*smooth(29,22,x)*(.55+.45*smooth(0,5,x))*(1+.52*clump)
    // The default part thins and lowers both halves at the philtrum.
    // A dense reference can fill the gap on upper lip skin, never the
    // nostrils, oral cavity or vermilion. Keep the legacy random stream.
    let centerExtra=0
    if(x<9&&z>120){
      const fill=smooth(9,3,x)*smooth(-39.8,-42,y)*smooth(-52,-47,y)*smooth(top+1,top+3,y)
      centerExtra=fill*Math.max(0,1.25-cover)
    }
    return {layer:'mustache',cover,centerExtra,side,sweep:.19+1.06*smooth(0,16,x),lift:.36,patch:0,cheek,
      clump,lay:lay*.75,depth:0,trim:.83+.17*smooth(0,9,x)}
  }
  const below=bottom-y
  const chin=smooth(1,6,below)
  const patch=smooth(1,4,below)*smooth(15,9,below)*smooth(13,7,x+Math.max(0,below-5)*.54)
  // A slight gap either side of the soul patch, denser chin and jaw, and
  // a diagonal cheek line up toward the sideburn. Turn in under the jaw.
  const hollows=bell((x-14)/9)*bell((below-7)/6)
  const depth=smooth(6,39,-y-52-.47*z)
  const cover=mask*(chin+(1-chin)*smooth(27,37,x))*(1-.85*hollows)*(1.1-.28*cheek)*(1-.76*depth)
  const jaw=smooth(-56,-99,y)
  const sweep=.17*(1-cheek)-cheek*(.28+.39*jaw)+.14*Math.sin(.09*x+.13*y)
  const lift=.32+.26*jaw+.1*(1-cheek)
  // Interpolate from cheeks down over the jaw and onto the underside.
  // These weights partition the surface without reseeding its follicles.
  const sideburn=smooth(50,63,x)*smooth(-66,-43,y)*smooth(95,78,z)
  const underside=smooth(3,14,-y-56-.5*z)
  const mandible=smooth(17,31,x)*smooth(0,12,-y-51-.32*z)*(1-underside)
  const zones=[sideburn,mandible,underside]
  return {layer:'beard',zones,cover,side,sweep,lift,patch,cheek,clump,lay,depth,
    trim:(1-.48*depth)*(.75+.25*smooth(border-4,border-23,y))}
}

// Stochastic rounding by neutral surface area (m² -> mm²), independent of
// UV scale. Reserve a second population so density strokes have headroom.
// A triangle owns its random stream, even when another triangle is masked.
export function plantFacialRoots({anchor,triangles},fuzz=false,extended=false){
  const layers={beard:[],mustache:[],fuzz:[]}
  const a=new Vector3(),e=new Vector3(),f=new Vector3(),normal=new Vector3(),p=new Vector3()
  for(let i=0;i<triangles.length;i+=3){
    const j=triangles[i]*3,k=triangles[i+1]*3,l=triangles[i+2]*3
    if(Math.max(j,k,l)>=Math.min(anchor.length,24049*3))continue
    a.fromArray(anchor,j)
    if(a.y<1.45||a.y>(fuzz?1.71:1.63)||a.z<.008)continue
    e.fromArray(anchor,k).sub(a)
    f.fromArray(anchor,l).sub(a)
    normal.crossVectors(e,f)
    const area=normal.length()
    if(!(area>1e-12))continue
    normal.normalize()
    if(normal.z+.8*Math.sign(a.x)*normal.x-.95*smooth(1.517,1.5,a.y)*normal.y<.16)continue
    const rng=random(Math.imul(i/3+1,0x9e3779b1)^(fuzz?92681:34873))
    const shell=Math.hypot(a.x,a.z-.024)+.24*(a.y-1.5)
    const count=Math.min(4096,Math.floor(area*1e6*(fuzz?.96:1.65)+rng()))
    for(let n=0;n<count;n++){
      let u=rng(),v=rng()
      if(u+v>1){u=1-u;v=1-v}
      const rank=rng()*2
      p.copy(a).addScaledVector(e,u).addScaledVector(f,v)
      const field=zone(anchor,p,fuzz,extended)
      if(!field||!(field.cover>0||field.centerExtra>0))continue
      const id=(i/3)*8192+2*n+Number(fuzz)
      layers[field.layer].push({j,k,l,u,v,id,position:p.clone(),field,rank,shell})
    }
  }
  // Composite the throat and jaw underside before the outer cheek and
  // chin. Keep adjacent roots of one triangle together in every pose.
  layers.beard.sort((a,b)=>a.shell-b.shell)
  return layers
}

// A linked region leaves the original field untouched. Explicit values
// crossfade at the border, including when only one region has any roots.
function regional(look,key){
  const values=beardZones.map(zone=>look['beard'+zone+key]??(key==='Direction'?0:-1))
  return (field,base)=>{
    let value=base
    for(let i=0;i<values.length;i++)if(values[i]>=0||key==='Direction')value+=field.zones[i]*(values[i]-base)
    return value
  }
}

// Swirl guides live in the neutral face volume, not the screen plane.
// Resolve the tangential heading around each guide in the root's own
// frame. With a full-strength painted guide its heading wins completely.
const centers=[[67,-36,61,23],[47,-87,78,22],[17,-109,80,17]]
function swirl(anchor,candidate,flow,strengths){
  const {j,k,l,position,field}=candidate
  const {side,zones}=field
  for(let i=0;i<strengths.length;i++){
    const power=strengths[i]*zones[i]
    if(!power)continue
    const [x,y,z,radius]=centers[i]
    const radial=new Vector3(1000*position.x-x*side,1000*position.y-1600-y,1000*position.z-z)
    const d=radial.length()
    if(d>=radius)continue
    const a=new Vector3().fromArray(anchor,j)
    const e=new Vector3().fromArray(anchor,k).sub(a),f=new Vector3().fromArray(anchor,l).sub(a)
    const normal=new Vector3().crossVectors(e,f).normalize()
    const down=e.multiplyScalar(flow.e).addScaledVector(f,flow.f).normalize()
    radial.projectOnPlane(normal)
    const tangent=new Vector3().crossVectors(normal,radial).multiplyScalar(Math.sign(power)*side)
    tangent.addScaledVector(radial,.18)
    const t=Math.abs(power)*smooth(radius,.5*radius,d)*smooth(0,2,radial.length())
    const axis=new Vector3().crossVectors(normal,down)
    tangent.normalize()
    return Math.atan2(t*tangent.dot(axis),1-t+t*tangent.dot(down))
  }
  return 0
}

export function rootDensity(look,layer){
  if(layer==='fuzz')return ()=>look.fuzzDensity*.01
  const beard=sat((look.beardDensity??0)*.01)
  if(layer==='mustache'){
    const absolute=look.beardMustacheDensity??-1
    const value=absolute<0?beard*sat((look.beardMustache??85)*.01):sat(absolute*.01)
    return ()=>value
  }
  const cheeks=sat((look.beardCheeks??80)*.01),chin=sat((look.beardChin??100)*.01)
  const patch=look.beardSoulPatchDensity??-1,amount=regional(look,'Density')
  return field=>{
    const linked=beard*(chin+field.cheek*(cheeks-chin))
    const base=amount(field,100*linked)*.01
    return patch<0?base:base+field.patch*(sat(patch*.01)-base)
  }
}

// Resolve the painted direction once on neutral skin. Storing its two
// coefficients on triangle edges carries shear as well as rigid rotation.
function flow(anchor,root,edit,drape,reach){
  const {j,k,l,field}=root
  const a=new Vector3().fromArray(anchor,j)
  const e=new Vector3().fromArray(anchor,k).sub(a),f=new Vector3().fromArray(anchor,l).sub(a)
  const n=new Vector3().crossVectors(e,f).normalize()
  const sweep=field.side*field.sweep*(1-drape*(1-field.cheek))
  const d=new Vector3(sweep,-1,-.06+.81*(field.depth??0)).projectOnPlane(n).normalize()
  if(edit.direction&&edit.weight){
    const brush=new Vector3().fromArray(edit.direction).projectOnPlane(n)
    if(brush.lengthSq()>1e-9)d.lerp(brush.normalize(),sat(edit.weight))
  }
  if(!(d.lengthSq()>1e-9))d.copy(e)
  const across=new Vector3().crossVectors(n,e).normalize()
  const b=d.dot(across)/f.dot(across)
  const weights={e:(d.dot(e)-b*f.dot(e))/e.lengthSq(),f:b}
  if(drape){
    // Keep a single downward field across the rounded chin. Projecting
    // down onto the tangent plane alone reverses where the skin turns
    // under. Carry the preferred lay in the same frame as the follicle.
    const {side,cheek,depth,lay}=field
    const target=new Vector3(side*(-.1*cheek+.27*lay),-1,.23+.28*depth+.18*lay+.28*field.patch)
    const clearance=.29+.1*depth
    target.addScaledVector(n,Math.max(0,clearance-target.dot(n))).normalize()
    const axis=new Vector3().crossVectors(n,d)
    weights.fall=[target.dot(d),target.dot(axis),target.dot(n),drape]
  }
  if(edit.guideDirection){
    const axis=new Vector3().crossVectors(n,d)
    weights.guide=t=>{
      const heading=new Vector3().fromArray(edit.guideDirection(t))
      return Math.atan2(heading.dot(axis),heading.dot(d))*edit.weight
    }
  }
  if(edit.clump&&reach){
    // Aim at the nearest point along the lock, allowing enough travel
    // parallel to the stroke for hairs that already lie near its centre.
    // Turn gradually so the root stays fixed and arc length is conserved.
    const aim=new Vector3()
    if(edit.clumpDirection)aim.fromArray(edit.clumpDirection).projectOnPlane(n)
    if(aim.lengthSq()<1e-9)aim.copy(d)
    aim.normalize().multiplyScalar(.0008*reach).add(new Vector3().fromArray(edit.clumpOffset))
    const side=new Vector3().crossVectors(n,d)
    const turn=Math.atan2(aim.dot(side),aim.dot(d))
    const guide=weights.guide,weight=edit.clump
    weights.guide=t=>(guide?.(t)??0)*(1-weight)+turn*weight*(.68+.64*t)
  }
  return weights
}

// Cache the additional sites once. Re-evaluate their weight alongside
// density on each cut change, without resampling the whole lower face.
export function rootCoverage(field,centerFill=0){
  return field.centerExtra?field.cover+sat(centerFill*.01)*field.centerExtra:field.cover
}

function rootEvaluator(anchor,look,layer,sample,eligible){
  const fitted=fittedSites(look,layer)?.sites
  const scales=strandLengths(look,layer)?.scales
  const center=look.faceGroomPhoto?.mustacheSites?.centerFill
  const coverage=rootDensity(look,layer),vary=look[layer+'Variation']*.01
  const trimRegion=layer==='beard'&&regional(look,'LengthMm')
  const rotate=layer==='beard'&&regional(look,'Direction')
  const strengths=beardZones.map(zone=>(look['beard'+zone+'Swirl']??0)*.01)
  const whorl=layer==='beard'&&strengths.some(Boolean)
  const length=layer==='mustache'&&look.mustacheLengthMm<0?Math.min(30,look.beardLengthMm):look[layer+'LengthMm']
  const maxLength=layer==='mustache'?30:layer==='beard'?60:4
  return function evaluate(candidate,i){
    const {id,field,position,j,k,l,u,v,rank}=candidate
    const photo=layer!=='fuzz'&&samplePhoto(look,layer,field.side,Math.abs(position.x)*1000,position.y*1000-1600)
    const site=fitted?.get(id)
    const densityAtRoot=fitted?(site?.density??0):photo?.density
    const edit=sample(position,id,photo?{density:densityAtRoot,direction:[field.side*photo.dx,photo.dy,0],weight:photo.confidence}:undefined)
    // The solver has already applied the fitted neck cut (12%). Preserve
    // subsequent slider changes and density strokes without a second taper.
    const calibrated=fitted&&layer==='beard'?1-.88*field.zones[2]:1
    let base=fitted?coverage(field)/calibrated:coverage(field)*rootCoverage(field,look.mustacheCenterFill)
    if(fitted&&field.centerExtra&&center!==undefined&&center!==look.mustacheCenterFill){
      base*=rootCoverage(field,look.mustacheCenterFill)/Math.max(1e-6,rootCoverage(field,center))
    }
    const variation=site?.variation??0
    if(variation&&!edit.guide){
      edit.length*=1+.60*variation
      edit.weight*=1-.52*variation
    }
    const amount=base*edit.density
    eligible[i]=base>0&&(rank<base*Math.max(1,edit.density)||edit.guide)
    if(!(amount>0)||rank>=amount&&!edit.guide)return
    const rng=random(Math.imul(id+1,0x85ebca6b)^Math.imul(look.fiberSeed??0,0x9e3779b1))
    const seed=rng(),noise=()=>2*rng()-1
    const clump=field.clump??0,lay=field.lay??0
    const trim=lerp(1,field.trim??1,sat(4*vary))
    const varied=trim*Math.max(.1,1+vary*(.89*noise()+.72*clump))
    const cut=trimRegion?trimRegion(field,length):length
    const natural=cut?Math.min(maxLength,Math.max(0,edit.guideLengthMm??cut*edit.length*varied)):0
    const reach=scales?Math.min(maxLength,natural*(scales.get(id)??1)):natural
    const diameter=look[layer+'DiameterMm']*edit.diameter*Math.max(.2,1+vary*(.56*noise()+.56*clump))
    const free=(1-edit.weight)*(1-.85*(edit.clump??0))
    const direction=(look[layer+'Direction']+(rotate?rotate(field,0):0))*Math.PI/180
    const drape=layer==='beard'?smooth(2.2,7,reach)*free*Math.max(0,Math.cos(direction)):0
    const root={id,j,k,l,u,v,guide:!!edit.guide,seed,diameter,gray:edit.gray,dye:edit.dye,reach,flow:flow(anchor,candidate,edit,drape,reach)}
    if(!reach)return root
    const curl=Math.min(1,look[layer+'Curl']*.01+.53*variation)
    root.clearance=smooth(.35,.95,reach)
    root.pitch=field.lift+.94*(look[layer+'Lift']*.01-.2)+vary*(.78*noise()+.49*clump)+edit.elevation
    if(layer==='mustache')root.pitch=Math.max(root.pitch,.44*free*smooth(1.8,4,reach))
    root.yaw=free*(direction*field.side+vary*(1.32*noise()+2.68*lay))
    if(whorl){
      const tilt=swirl(anchor,candidate,root.flow,strengths)
      root.yaw+=free*tilt
      if(root.flow.fall)root.flow.fall[3]*=Math.max(0,Math.cos(tilt))
    }
    root.bend=-(.1+.18*field.cheek)+.2*noise()*vary
    root.turn=free*curl*(.58*field.side+3*noise()+4*lay)
    root.wave=free*curl*(.35+.65*vary)*noise()
    root.ripple=drape*Math.min(.65,2.6*curl)*(.55+vary*noise())
    return root
  }
}

function collect(candidates,resolved,eligible,priorSites){
  const roots=[],shavedRoots=[],sites=priorSites??[]
  let longest=0
  for(let i=0;i<candidates.length;i++){
    if(!priorSites&&eligible[i])sites.push(candidates[i].position)
    const root=resolved[i]
    if(!root)continue
    if(!root.reach)shavedRoots.push(root)
    else{
      roots.push(root)
      longest=Math.max(longest,root.reach)
    }
  }
  return {roots,shavedRoots,longest,sites}
}

export function activeFacialRoots(anchor,candidates,look,layer){
  const sample=createGroomSampler(look,layer)
  if(sample.guides)for(const r of candidates)sample.candidate(r.position,r.id)
  const eligible=new Uint8Array(candidates.length)
  const resolved=candidates.map(rootEvaluator(anchor,look,layer,sample,eligible))
  return collect(candidates,resolved,eligible)
}

// baseKey covers global controls and the reference photo. Brush changes
// replay the full ordered field only at candidates touched by the edit.
export function createFacialRootUpdater(anchor,layer){
  let source,key,groom,eligible,resolved,sites
  return function update(candidates,look,baseKey){
    const full=source!==candidates||key!==baseKey
    if(source!==candidates){
      source=candidates
      groom=createSpatialGroom(candidates,layer)
      eligible=new Uint8Array(candidates.length)
    }
    key=baseKey
    const {sample,dirty}=groom(look,full)
    const evaluate=rootEvaluator(anchor,look,layer,sample,eligible)
    const changed=full?null:[]
    if(full){
      resolved=candidates.map(evaluate)
      sites=null
    }else for(const i of dirty){
      const before=eligible[i]
      resolved[i]=evaluate(candidates[i],i)
      if(before!==eligible[i])sites=null
      changed.push(candidates[i].id)
    }
    const result=collect(candidates,resolved,eligible,sites)
    sites=result.sites
    return {...result,changed}
  }
}
