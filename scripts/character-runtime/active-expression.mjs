// Private offline calibration. Keep project control IDs and the full-scale
// response of the fitted rig while shaping intermediate corrective motion.
import {readArray} from '../../src/character/arrays.js'
import {reachMM} from './expression-refit.mjs'
import {repack} from './procedural-mouth.mjs'

// Project each input onto the fitted skeleton. Estimate motion in mm
// rather than comparing translation, rotation and scale as equal units.
function motionProfiles(head){
  const {jointControlOffsets:offsets,jointChannels:channels,jointValues:values}=head
  const reach=reachMM(head)
  if(offsets.length!==809||offsets[0]||offsets.at(-1)!==values.length||
     offsets.some((v,i)=>i&&v<offsets[i-1])||channels.length!==values.length||
     !values.every(Number.isFinite)||channels.some(i=>i>=9*reach.length))throw Error('Invalid corrective motion')
  return Array.from({length:808},(_,r)=>{
    const energy=new Float64Array(reach.length)
    let total=0
    for(let i=offsets[r];i<offsets[r+1];i++){
      const j=Math.floor(channels[i]/9),axis=channels[i]%9
      const mm=values[i]*(axis<3?10:axis<6?reach[j]*Math.PI/180:reach[j])
      energy[j]+=mm*mm
      total+=mm*mm
    }
    if(!Number.isFinite(total))throw Error('Invalid fitted motion')
    return total?energy.map(v=>Math.sqrt(v/total)):null
  })
}

function overlap(a,b){
  if(!a||!b)return 0
  let sum=0
  for(let j=0;j<a.length;j++)sum+=a[j]*b[j]
  return Math.min(1,sum)
}

export function fitActiveExpression(head){
  const {psdRows:rows,psdCols:cols,psdValues:values,raw}=head
  if(!rows.length||rows.length!==cols.length||rows.length!==values.length||head.psdCurveOffsets||
     !raw.length||raw.length>263||cols.some(c=>c>=raw.length)||
     rows.some((r,i)=>r<263||r>=808||i&&r<rows[i-1])||
     !values.every(v=>Number.isFinite(v)&&v>0))throw Error('Invalid active products')
  const motion=motionProfiles(head)
  const starts=[0],outRows=[],outCols=[],gains=[]
  let maxRelative=0,minOverlap=1
  for(let start=0;start<rows.length;){
    const row=rows[start],inputs=new Set()
    let next=start
    while(next<rows.length&&rows[next]===row)inputs.add(cols[next++])
    if(inputs.size<2||inputs.size!==next-start)throw Error('Invalid product inputs')

    // The additional control is the closest raw action with overlapping
    // motion outside the original input set. It cannot start a pose alone.
    let driver=-1,best=0
    for(let i=0;i<raw.length;i++){
      if(inputs.has(i))continue
      const score=overlap(motion[row],motion[i])
      if(score>best){driver=i;best=score}
    }
    if(driver<0)throw Error('No neighboring corrective driver')
    minOverlap=Math.min(minOverlap,best)
    let slope=1,full=1
    for(let i=start;i<next;i++){
      // Share a small easing budget among the active inputs. Stronger
      // overlap permits a softer onset, with a smaller step for long products.
      const damping=(2+best+overlap(motion[row],motion[cols[i]]))*1e-7/Math.sqrt(inputs.size)
      const gain=Math.fround(values[i]*(1-damping))
      if(!(gain>0&&gain<values[i]))throw Error('Invalid corrective slope')
      outRows.push(row);outCols.push(cols[i]);gains.push(gain)
      slope*=gain
      full*=values[i]
    }
    // The last coefficient controls curvature and the neighboring action.
    // Retain the original clipping threshold after packing to float32.
    const lift=Math.fround(full-slope)
    if(!(lift>0)||!Number.isFinite(Math.fround(full))||Math.fround(slope+lift)!==Math.fround(full))
      throw Error('Unrepresentable corrective curve')
    outRows.push(row);outCols.push(driver);gains.push(lift)
    starts.push(gains.length)
    maxRelative=Math.max(maxRelative,lift/full)
    start=next
  }
  const changed={psdRows:Uint16Array.from(outRows),psdCols:Uint16Array.from(outCols),
    psdValues:Float32Array.from(gains),psdCurveOffsets:Uint32Array.from(starts)}
  return {changed,summary:{curves:starts.length-1,adjusted:values.length,terms:gains.length,maxRelative,minOverlap}}
}

export function installActiveExpression({head,assets}){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  if(!face.petiteFrame||face.expressionTrim?.version!==1||face.activeExpression||face.parameters.psdCurveOffsets)
    throw Error('Expected a trimmed Petite rig without active curve fitting')
  const source=assets.get('face.student')
  for(const key of ['psdRows','psdCols','psdValues','jointControlOffsets','jointChannels','jointValues']){
    const ref=face.parameters[key],stored=readArray(source,ref),actual=head[key]
    if(ref[1]<face.layerBytes||stored.constructor!==actual.constructor||
       stored.length!==actual.length||!stored.every((v,i)=>v===actual[i]))throw Error('Stale corrective inputs')
  }
  const {changed,summary}=fitActiveExpression(head)
  face.parameters.psdCurveOffsets=['u4',0,0]
  const bytes=repack(face,source,source.subarray(0,face.layerBytes),changed)
  face.activeExpression={version:1,source:'fitted-rig'}
  assets.set('face.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return summary
}
