// Offline refinement of the private collar band. Never update a user's
// installed head, saved positions or body controls.
import {neckPortrait} from '../../src/character/neck-transition.js'

// A single representable step toward local diffusion. Use the secant
// through the two rigid islands as a weak prior on flat neighborhoods.
export function fitNeckTransition({originMesh:p,quads},mask){
  const n=mask.length
  if(!(mask instanceof Float32Array)||n<3||p.length%3||p.length<3*n||
     !quads.length||quads.length%4)throw Error('Invalid neck surface')
  let bottom=-Infinity,top=Infinity
  const ring=new Map()
  for(const [i,w] of mask.entries()){
    const y=p[3*i+1]
    if(!Number.isFinite(y)||!(w>=0&&w<=1))throw Error('Invalid neck sample')
    if(w===0)bottom=Math.max(bottom,y)
    else if(w===1)top=Math.min(top,y)
    else ring.set(i,new Set())
  }
  if(!ring.size||!(bottom<top)||!Number.isFinite(top-bottom))throw Error('Overlapping neck islands')
  for(let i=0;i<quads.length;i+=4)for(let j=0;j<4;j++){
    const a=quads[i+j],b=quads[i+(j+1)%4]
    if(!Number.isInteger(a)||a<0||a>=p.length/3||a===b)throw Error('Invalid collar edge')
    if(a>=n||b>=n){
      if(a<n&&mask[a]||b<n&&mask[b])throw Error('Open neck seam')
      continue
    }
    ring.get(a)?.add(b)
    ring.get(b)?.add(a)
  }
  const ids=[],weights=[],next=mask.slice(),bits=new Uint32Array(next.buffer)
  for(const [v,neighbors] of ring){
    if(!neighbors.size)throw Error('Detached neck sample')
    const i=3*v
    let sum=0,norm=0
    for(const u of neighbors){
      const j=3*u,d=Math.hypot(p[i]-p[j],p[i+1]-p[j+1],p[i+2]-p[j+2])
      if(!(d>0&&Number.isFinite(d)))throw Error('Invalid collar spacing')
      sum+=mask[u]/d
      norm+=1/d
    }
    const height=Math.max(0,Math.min(1,(p[i+1]-bottom)/(top-bottom)))
    const target=(15*sum/norm+height)/16
    const direction=Math.sign(target-mask[v])
    // Positive Float32 values are monotonically ordered by their bit patterns.
    // Do not merge a transition point into either fixed island.
    bits[v]+=direction
    if(next[v]===0||next[v]===1)next[v]=mask[v]
    ids.push(v)
    weights.push(next[v])
  }
  return {version:1,split:(top+bottom)*.5,ids,weights}
}

export function installNeckTransition({assets,head,body}){
  const spec=JSON.parse(assets.get('model.json')),card=spec.portrait
  const {mask}=head,n=spec.body.headCount
  if(!spec.face.petiteFrame||mask.length!==n||card.fit.neckTransition!==undefined||
     !Array.isArray(card.fit.gains)||card.fit.gains.length!==n||
     !card.fit.gains.every((x,i)=>x===mask[i]))throw Error('Expected the current Petite collar')
  const band=fitNeckTransition(body,mask)
  card.fit.neckTransition=band
  delete card.fit.gains
  const {gains}=neckPortrait(card,body.originMesh,n).fit
  let changed=0,peak=0
  for(const [i,v] of gains.entries()){
    const w=mask[i]
    if(w===v)continue
    if(!w||w===1||[.9,.99].some(c=>(w<c)!==(v<c)))throw Error('Neck editing boundary changed')
    changed++
    peak=Math.max(peak,Math.abs(v-w))
  }
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {fixed:n-band.ids.length,transition:band.ids.length,changed,peak}
}
