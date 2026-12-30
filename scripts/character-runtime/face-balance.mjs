// Offline only. Resolve cancellations between the two local skin fits,
// then finish the central pupil and the secondary lash attachments.
import {readArray} from '../../src/character/arrays.js'
import {HEAD,LEFT,RIGHT,LIDS,LASH} from '../../src/head/archive.js'
import {surfaceWeights} from './skin-refresh.mjs'
import {completeWeights} from './skin-complete.mjs'

// Transfer the smallest common Float32 increment between two sets. A
// group moves as a unit so ties survive. Reject any rounding or rank swap
// before changing the output, even for rows below the four export slots.
export function transferSkin(row,weights,out,a,b,direction){
  if(!a.length||!b.length||!direction)throw Error('Missing skin contributors')
  const high=Math.max(...a.map(i=>weights[i]),...b.map(i=>weights[i]))
  const step=2**(Math.floor(Math.log2(high))-23)
  for(const sign of [direction,-direction]){
    const delta=i=>a.includes(i)?sign*step*b.length:b.includes(i)?-sign*step*a.length:0
    const next=row.map(i=>weights[i]+delta(i))
    if(next.some((w,k)=>!(w>0&&w<1)||Math.fround(w)!==w||
      k&&Math.sign(next[k-1]-w)!==Math.sign(weights[row[k-1]]-weights[row[k]])))continue
    if(next.reduce((sum,w,k)=>sum+(w-weights[row[k]]),0)!==0)throw Error('Unbalanced skin transfer')
    for(const [k,i] of row.entries())out[i]=next[k]
    return step*Math.max(a.length,b.length)
  }
  throw Error('No rank-preserving skin transfer')
}

export function balanceFace(head,body,out){
  const {skinOffsets:o,skinIds:ids,skinWeights:w,native,mean,eyeRings}=head
  if(o.length!==LIDS+LASH+1||o.at(-1)!==w.length||ids.length!==w.length||
     native.length!==3*(o.length-1)||head.mask.length!==HEAD||eyeRings?.length!==2)
    throw Error('Unexpected facial skin dimensions')
  const stats={skin:0,poles:0,lashes:0,peak:0}
  const row=v=>{
    const r=[]
    let sum=0
    for(let i=o[v];i<o[v+1];i++){
      if(!head.jointNames[ids[i]]||!(w[i]>0&&w[i]<=1))throw Error('Invalid skin contributor')
      r.push(i)
      sum+=w[i]
    }
    if(Math.abs(sum-1)>1e-6)throw Error('Invalid facial skin sum')
    return r.sort((i,j)=>w[j]-w[i])
  }
  function move(key,r,a,b,direction){
    const delta=transferSkin(r,w,out,a,b,direction)
    stats[key]++
    stats.peak=Math.max(stats.peak,delta)
  }
  // Predict the two independent smoothing directions from this fit, with
  // no reference mesh. Where they cancel exactly, let the anatomical field
  // with the strongest net gradient absorb a final sub-step.
  const surface=surfaceWeights(head,body).weights
  const local=completeWeights(head,body).skinWeights
  const slope=i=>(surface[i]-w[i])+(local[i]-w[i])
  for(let v=0;v<HEAD;v++){
    const r=row(v)
    const stalled=r.filter(i=>surface[i]!==w[i]&&!slope(i))
    if(!stalled.length)continue
    const lead=r.reduce((a,b)=>Math.abs(slope(a))>=Math.abs(slope(b))?a:b)
    const group=r.filter(i=>w[i]===w[lead])
    move('skin',r,group,stalled,Math.sign(slope(lead)))
  }
  // The six annular bands are already smooth. Ease only the central pole
  // toward its adjacent band. Leave the single-joint sclera intact.
  for(const [side,start] of [LEFT,RIGHT].entries()){
    const ring=eyeRings[side],r=row(start+ring[0]),next=row(start+ring[1])
    const neighbour=next.find(i=>ids[i]===ids[r[0]])
    if(r.length!==2||neighbour===undefined||w[neighbour]>=w[r[0]])throw Error('Invalid pupil pole')
    move('poles',r,[r[0]],[r[1]],-1)
  }
  // The previous ribbon fit already balanced the two largest influences.
  // Move the remaining mass toward the nearer fitted pivots, using the
  // second contributor as the counterweight only on a three-joint row.
  for(let v=LIDS;v<LIDS+LASH;v++){
    const r=row(v)
    if(r.length<3)continue
    const cut=r.length===3?1:2,lead=r[cut]
    const a=r.filter(i=>w[i]===w[lead]),b=r.filter(i=>w[i]<w[lead])
    const distance=list=>list.reduce((sum,i)=>{
      const j=3*ids[i],p=3*v
      return sum+(native[p]-mean[j])**2+(native[p+1]-mean[j+1])**2+(native[p+2]-mean[j+2])**2
    },0)/list.length
    move('lashes',r,a,b,distance(a)<=distance(b)?1:-1)
  }
  return stats
}

export function installSkinBalance({head,body,assets}){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  if(!face.skinCompletion||!face.pupilRefit||face.skinBalance||face.rigGraph||
     spec.portrait.layout.lashSurface!==1)throw Error('Expected a fitted facial skin before rig conversion')
  const bytes=Buffer.from(assets.get('face.student'))
  for(const name of ['skinOffsets','skinIds','skinWeights']){
    const ref=face.parameters[name],span=readArray(bytes,ref)
    if(ref[1]<face.layerBytes||span.length!==head[name].length||span.some((x,i)=>x!==head[name][i]))
      throw Error('Stale facial skin')
  }
  const out=readArray(bytes,face.parameters.skinWeights)
  if(!(out instanceof Float32Array)||out.buffer!==bytes.buffer)throw Error('Invalid facial skin span')
  const stats=balanceFace(head,body,out)
  face.skinBalance={version:1}
  assets.set('face.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return stats
}
