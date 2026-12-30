import {mapSize as N,packFaceMap,unpackFaceMap} from '../../../src/skin/face-map.js'
import {readSkinFile,skinValues} from '../../../src/skin/file.js'
import {clamp,location} from '../../../src/app/appearance/transfer.js'

const area=N*N
export function ramp(a,b,x){
  const t=clamp((x-a)/(b-a))
  return t*t*(3-2*t)
}

export function evidence(){
  const field=()=>new Float32Array(area)
  return {weight:field(),coverage:field(),light:field(),red:field(),blue:field()}
}

// L is the weighted mean of log RGB deltas in linear light. Red and blue
// are log R/G and B/G ratios. A neutral exposure change cancels in both.
// Fit two columns from sampleSkin in src/skin/material.js. This is a
// bounded local approximation: scattering and tone mapping are nonlinear.
export function solveChannels(light,red,blue,warm){
  const r=.77-.39*warm,g=.87+.15*warm,b=.98+.38*warm
  const tintL=.27*.2126-.32*.7152-.48*.0722
  const darkL=.2126*r+.7152*g+.0722*b
  const pigment=(tintL*red/.59-light)/(darkL+tintL*(g-r)/.59)
  const redness=(red-(g-r)*pigment)/.59
  const error=Math.abs(blue-((g-b)*pigment-.16*redness))
  // Uncoloured dark structures are ambiguous between a crease, hair
  // and a shadow. Never explain them with cancelling colour controls.
  const chroma=ramp(.014,.055,Math.abs(red))
  const agreement=ramp(.095,.025,error)*ramp(.36,.2,Math.abs(light))
  return {pigment,redness,confidence:agreement*chroma}
}

function read(e,i){
  const w=e.weight[i]
  if(!(w>.001&&e.coverage[i]>.05))return
  return {light:e.light[i]/w,red:e.red[i]/w,blue:e.blue[i]/w,
    quality:clamp(w/e.coverage[i])*ramp(.05,.65,e.coverage[i])}
}

// Score overlap before fusing views. A conflict abstains at the texel
// instead of splitting the difference or copying the most frontal view.
export function fuse(front,left,warm){
  const map={pigment:new Float32Array(area),redness:new Float32Array(area),
    confidence:new Float32Array(area),status:new Uint8Array(area)}
  const counts={frontOnly:0,leftOnly:0,agree:0,conflict:0,ambiguous:0,unobserved:0}
  for(let i=0;i<area;i++){
    const a=read(front,i),b=read(left,i)
    if(!a&&!b){counts.unobserved++;continue}
    if(!a||!b){
      counts[a?'frontOnly':'leftOnly']++
      map.status[i]=a?1:2
      continue
    }
    const gap=Math.hypot(a.light-b.light,1.65*(a.red-b.red),a.blue-b.blue)
    if(gap>.115||a.red*b.red<-.0006){
      counts.conflict++;map.status[i]=4
      continue
    }
    const support=v=>solveChannels(v.light,v.red,v.blue,warm).confidence
    if(Math.min(support(a),support(b))<.1){counts.ambiguous++;continue}
    const u=a.quality/(a.quality+b.quality||1)
    const mix=k=>a[k]*u+b[k]*(1-u)
    const value={light:mix('light'),red:mix('red'),blue:mix('blue')}
    const quality=Math.sqrt(a.quality*b.quality)*ramp(.13,.044,gap)
    const d=solveChannels(value.light,value.red,value.blue,warm)
    const confidence=d.confidence*quality
    if(confidence<.08){counts.ambiguous++;continue}
    map.pigment[i]=clamp(d.pigment,-.14,.14)
    map.redness[i]=clamp(d.redness,-.16,.16)
    map.confidence[i]=confidence
    map.status[i]=3
    counts.agree++
  }
  return {map,counts}
}

// Preserve the user's original chart, sheen, lip material, library and
// controls. A disabled map channel stays disabled on an existing chart.
export function proposedSkin(look,{map},strength=.7){
  if(!Number.isFinite(strength)||strength<=0||strength>1)throw Error('Strength must be in (0, 1].')
  if((look.skinSource??'studio')!=='studio'||look.renderStyle==='anime'||
    (look.creatorMaterials?.enabled&&!look.creatorMaterials.inherit))
    throw Error('Use Realistic Full with the Studio skin and inherited source materials.')
  const skin=skinValues(look)
  const bytes=skin.faceMap?unpackFaceMap(skin.faceMap):new Uint8Array(3*area)
  if(!skin.faceMap){
    for(let i=0;i<area;i++)bytes[3*i+1]=128
    skin.skinMapDepth||=100
    skin.skinMapRed||=75
  }
  const stats={changed:0,pigment:0,redness:0,clamped:0}
  for(let i=0;i<area;i++){
    if(map.status[i]!==3)continue
    const amount=map.confidence[i]*strength
    if(!(amount>0))continue
    const [x,y]=location(i)
    const cheek=Math.exp(-(((Math.abs(x)-39)/25)**2+((y+16)/18)**2))
    const nose=Math.exp(-((x/15)**2+((y+16)/25)**2))
    const coverage=((1-nose)*((1-cheek)*skin.skinMapOuter+cheek*skin.skinMapCheek)+nose*skin.skinMapNose)/100
    if(coverage<.15)continue
    let changed=false
    for(const [channel,key,gain] of [[0,'pigment',skin.skinMapDepth],[1,'redness',skin.skinMapRed]]){
      if(gain<5)continue
      const j=3*i+channel
      const step=clamp(255*map[key][i]*amount/(coverage*gain*.01),-36,36)
      const next=Math.round(bytes[j]+step)
      if(next<0||next>255)stats.clamped++
      const value=clamp(next,0,255)
      if(bytes[j]!==value){stats[key]++;changed=true;bytes[j]=value}
    }
    if(changed)stats.changed++
  }
  if(!stats.changed)return {stats,document:null}
  skin.faceMap=packFaceMap(bytes)
  const document={format:'humanoit-skin-1',skin}
  readSkinFile(document)
  return {stats,document}
}
