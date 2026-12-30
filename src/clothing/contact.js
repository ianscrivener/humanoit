// Material coordinates are in the neutral body, in metres.
// The same coordinates cut the fitted shell and locate pressure on animated skin.
import {clamp,smooth} from '../dynamics/contact.js'
import {hasWaistTape} from './support.js'
import {waistHeight} from './pattern-fit.js'
import {bandStiffness} from './garment-response.js'
import {contactRegion,templates} from './definitions.js'
import {damageRun,tearValue} from './knit-damage.js'
import {indentation as travel} from '../dynamics/loads.js'
export {createPressurePreview} from '../dynamics/loads.js'

export const bandCoordinate=(x,y,z,tiltDegrees=0)=>y+.042*(Math.abs(x)-.106)+Math.tan(tiltDegrees*Math.PI/180)*z
export const bandEdge=height=>.497+.00128*height

const options=item=>item.regions?.[contactRegion(item)]
const presses=item=>{
  if(item.visible===false)return false
  const c=options(item)?.contact
  if(!c?.enabled||c.width<=0||c.ratio>=100||c.stiffness<=0||c.depth<=0)return false
  if(item.pattern)return item.pattern.panels.some(p=>p.points.some(q=>
    q.pin&&q.elastic?.enabled&&q.elastic.ratio<1&&q.elastic.strength>0))
  return contactRegion(item)!=='whole'||item.type==='skirt'
}

export const hasPressure=wardrobe=>!!wardrobe?.items?.some(presses)
export function hasContacts(wardrobe,layerFor){
  return !!wardrobe?.items?.some(item=>{
    if(item.visible===false)return false
    if(presses(item))return true
    const layer=layerFor?.(item.id)
    const runs=layer?.tearFields?.()??item.damageBake?.marks
    return runs?.some(r=>r.kind!=='run'&&wornOn(item,r.side))||layer?.gripContacts?.()?.length
  })
}

export function legacyCuff(look,wardrobe){
  const replaced=wardrobe?.items?.some(i=>i.visible!==false&&templates[i.type]?.coverage==='fittedStockings')
  return look.clothing&&!replaced&&look.stockings>0?bandEdge(look.stockTop)-.0125:null
}

function bandLoad({width,depth,stiffness,ratio},leg,offset=0){
  const strain=Math.max(0,100/Math.max(1,ratio)-1)
  const response=stiffness>0?bandStiffness(stiffness*10,1.5,1+strain):0
  const touch=leg?1-smooth((offset-1)/4):1-smooth((offset-5)/10)
  return {load:response*.001*strain*touch,limit:Math.min(depth,width*.32)*.001}
}

// Allow the inspector to preview an unbound band as well as a prepared one.
export function indentation(c,softness){
  return travel(c.load==null?bandLoad(c,contactRegion(c)==='band',c.offset):c,softness)
}

// Convert the cut into a support plane or a set of moving edge samples.
// Widths and offsets arrive in millimetres. The receiving body uses metres.
export function garmentContacts(wardrobe,model){
  const out=[]
  for(const item of wardrobe?.items??[]){
    if(!presses(item))continue
    const region=contactRegion(item),leg=region==='band'
    const waist=region==='belt'||item.type==='skirt'
    if(!leg&&model&&!hasWaistTape(model))continue
    const {fit,contact}=options(item)
    const {width,bulge,recovery}=contact
    const {height=54,tilt=0}=fit??{}
    const offset=item.regions.whole?.fit?.offset??0
    const half=width*.0005,sliding=templates[item.type]?.slide
    const plane=leg?{x:.042,z:Math.tan(tilt*Math.PI/180),level:bandEdge(height)-half+.042*.106}:
      waist?{x:0,z:0,level:waistHeight(model,model?.restPositions)+(region==='belt'?half:-half)}:null
    out.push({id:item.id,side:item.side,region:leg?'legs':waist?'torso':null,
      plane,...bandLoad(contact,leg,offset),half,bulge,recovery,
      spread:sliding?clamp(half*2.3,.014,.026):0,sweep:sliding&&width<=20?[.35,.75]:null})
  }
  return out
}

// Keep the serialized fields and their order stable for existing skirt and
// dress drapes. A derived solver descriptor is free to evolve independently.
export function fittedBandKeys(wardrobe){
  const out=[]
  for(const item of wardrobe?.items??[]){
    if(item.visible===false)continue
    const {type,side,regions}=item
    const offset=regions?.whole?.fit?.offset??0
    if(contactRegion(item)==='band'&&presses(item)){
      const {width,ratio,stiffness,depth,bulge,recovery}=regions.band.contact
      const {height=54,tilt=0}=regions.band.fit
      out.push({type,side,width,ratio,stiffness,depth,bulge,recovery,height,tilt,offset})
    }
    if(item.damageBake&&offset<5){
      const marks=item.damageBake.marks.filter(m=>m.kind==='opening'&&withinCut(item,m))
      if(marks.length)out.push({type,side,offset,marks})
    }
  }
  return out
}

// This subset is safe to serialize as part of a motion cache key. A cut
// can change which marks apply even with the compression band disabled.
export function contactSignature(wardrobe){
  const damage=[]
  for(const item of wardrobe?.items??[]){
    if(item.visible===false||!item.damageBake)continue
    const {whole,band}=item.regions
    damage.push([item.id,item.side,band.fit,band.contact.width,whole.fit.offset,item.damageBake])
  }
  return {garments:garmentContacts(wardrobe),damage}
}

const wornOn=(item,side)=>item.side!=='left'&&item.side!=='right'||side===item.side[0]
const support=['legs','feet']
function withinCut(item,mark){
  const fit=item.regions.band.fit,linked=fit.highTop&&item.side==='both'
  const edge=linked ? .87 : bandEdge(fit.height??54)-(item.regions.band.contact?.width??25)*.001
  return wornOn(item,mark.side)&&bandCoordinate(...mark.point,linked?0:fit.tilt)<=edge
}
function authoredRuns(item){
  return item.damageBake?.marks.filter(m=>m.kind==='opening'&&withinCut(item,m)).map(damageRun)??[]
}

// Before a layer exists (first worker tick, headless export) the fitted cut
// is attached, with no lift. An existing layer owns the effective geometry,
// including an intentionally empty list after repairing all draft marks.
export function prepareContacts(wardrobe,layerFor=()=>undefined,model){
  const garments=garmentContacts(wardrobe,model)
  const patches=[],layers=new Map(),fallback=new Map(),activeSources=new Set()
  for(const item of wardrobe?.items??[]){
    if(item.visible===false)continue
    activeSources.add(item.id)
    const layer=layerFor(item.id)
    if(layer)layers.set(item.id,layer)
    const runs=layer?.tearFields?.()??authoredRuns(item)
    for(const run of runs){
      const {side,center,size}=run
      if(run.kind==='run'||!wornOn(item,side))continue
      if(!layer?.contact){
        if(!fallback.has(item.id))fallback.set(item.id,[])
        fallback.get(item.id).push(run)
      }
      const touch=1-smooth(((item.regions.whole.fit.offset??0)-1)/4)
      if(!touch)continue
      const radius=run.width&&run.length ? .5*Math.max(run.width,run.length)+.024 : 0
      const sample=layer?.contactAtHole?p=>layer.contactAtHole(run,p):
        p=>touch*smooth((tearValue(run,p.x,p.y,p.z)-.42)/.58)
      patches.push({id:item.id,side,center,support,region:center.y<.132?'feet':'legs',
        width:radius||(size<=.75?.039:.067),length:radius||(size<=.75?.11:.174),
        limit:.0014,sample})
    }
    for(const grip of layer?.gripContacts?.()??[]){
      const {center,side,radius,vector}=grip
      if(!wornOn(item,side)||!(grip.grip>0)||!(radius>0))continue
      patches.push({id:item.id,key:item.id+'/'+grip.id,center,side,support,radius,
        region:center.y<.132?'feet':'legs',vector,grip:clamp(grip.grip),
        attached:layer.contact?p=>layer.contact(side,p):undefined})
    }
  }
  function contactAt(id,side,p){
    const layer=layers.get(id)
    if(layer?.contact)return layer.contact(side,p)
    let coverage=1
    for(const run of fallback.get(id)??[])coverage=Math.min(coverage,1-tearValue(run,p.x,p.y,p.z))
    return coverage
  }
  return {garments,patches,activeSources,contactAt,elasticEdges:id=>layers.get(id)?.elasticEdges?.()}
}

// Compare the current cloth to its skin attachment points. Keeping the samples
// in the neutral body frame avoids a one-step lag on a moving torso.
export function createWaistContact(body){
  let samples=[],edges=[],binding
  function update(pattern,cloth,frame){
    if(binding!==pattern){
      binding=pattern
      const elastic=new Map(),pinned=[]
      for(const [a,b,e] of pattern.elastic??[]){
        if(!e.enabled)continue
        const load=clamp((1-e.ratio)*e.strength/(.05*.7))
        for(const i of [a,b])elastic.set(i,Math.max(elastic.get(i)??0,load))
        if(load&&(!pattern.pinnedElastic||pattern.pinnedElastic.has(e))){
          const strain=1/Math.max(.1,e.ratio)-1
          pinned.push({a,b,load:-Math.expm1(-32*strain*e.strength)})
        }
      }
      const level=waistHeight(frame,frame.restPositions)
      samples=(pattern.anchors??[]).filter(pin=>elastic.has(pin.id)).map(({id,a,b,c,w})=>{
        const p=body.anchor
        const value=(v,k)=>v[3*a+k]*w[0]+v[3*b+k]*w[1]+v[3*c+k]*w[2]
        const dh=Math.abs(value(frame.restPositions??p,1)-level)
        const load=elastic.get(id)*(1-smooth((dh-.012)/.025))
        return {id,value,triangle:[a,b,c],x:value(p,0),y:value(p,1),z:value(p,2),weight:1,load}
      })
      edges=[]
      const pins=new Map(samples.map(s=>[s.id,s]))
      for(const edge of pinned){
        const a=pins.get(edge.a),b=pins.get(edge.b)
        if(a&&b)edges.push({a,b,load:edge.load})
      }
    }
    const p=cloth.positions,q=frame.positions
    for(const s of samples){
      const k=s.id*3
      const gap=Math.hypot(p[k]-s.value(q,0),p[k+1]-s.value(q,1),p[k+2]-s.value(q,2))
      s.touch=1-smooth((gap-.007)/.010)
      s.weight=s.load*s.touch
    }
  }
  function contact(side,anchor){
    if(!binding||side!=='waist')return 1
    let sum=0,total=0
    for(const s of samples){
      const d2=(s.x-anchor.x)**2+(s.z-anchor.z)**2
      if(d2>.047**2)continue
      const weight=(1-d2/.047**2)**2
      sum+=s.weight*weight
      total+=weight
    }
    return total?sum/total:0
  }
  return {update,contact,elasticEdges:()=>edges}
}
