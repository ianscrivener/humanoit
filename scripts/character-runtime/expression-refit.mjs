import {repack} from './procedural-mouth.mjs'

// Estimate a lever arm in mm for each local rotation and scale. A hinge
// also moves the points skinned to its descendants. Use their actual
// distances from the hinge in the current fitted rest frame.
export function reachMM({jointNames,native,bindOrigin,parents,skinOffsets,skinIds,skinWeights}){
  const count=jointNames.length,radius=new Float64Array(count)
  if(bindOrigin.length!==3*count||parents.length!==count||parents[0]!==0||
     parents.some((p,j)=>j&&(!Number.isInteger(p)||p<0||p>=j))||
     native.length!==3*(skinOffsets.length-1)||skinOffsets[0]!==0||skinOffsets.at(-1)!==skinIds.length||
     skinIds.length!==skinWeights.length||!bindOrigin.every(Number.isFinite)||!native.every(Number.isFinite))
    throw Error('Invalid expression bind frame')
  for(let v=0;v<skinOffsets.length-1;v++){
    if(skinOffsets[v]>skinOffsets[v+1])throw Error('Invalid expression skin span')
    for(let i=skinOffsets[v];i<skinOffsets[v+1];i++){
      if(!Number.isInteger(skinIds[i])||skinIds[i]<0||skinIds[i]>=count||!Number.isFinite(skinWeights[i]))throw Error('Invalid expression skin influence')
      if(!skinWeights[i])continue
      for(let j=skinIds[i];;j=parents[j]){
        const x=native[3*v]-bindOrigin[3*j],y=native[3*v+1]-bindOrigin[3*j+1],z=native[3*v+2]-bindOrigin[3*j+2]
        radius[j]=Math.max(radius[j],x*x+y*y+z*z)
        if(!j)break
      }
    }
  }
  return radius.map(squared=>10*Math.sqrt(squared))
}

// A private variation of the supplied responses, retaining their source
// and control graph. Share a gain across mirrored joints, all nine axes,
// raw drivers and their corrective rows so cancellations survive the fit.
export function refitExpression(head){
  const {jointNames,jointChannels:channels,jointValues:source}=head
  if(source.length!==channels.length||!source.every(Number.isFinite)||channels.some(c=>!Number.isInteger(c)||c<0||c>=9*jointNames.length))
    throw Error('Invalid expression responses')
  const radius=reachMM(head),group=jointNames.map(name=>name.replace(/^FACIAL_[LR]_/,'FACIAL_pair_'))
  const peaks=new Map()
  for(let i=0;i<source.length;i++){
    if(!source[i])continue
    const c=channels[i],j=Math.floor(c/9),axis=c%9
    const unitMM=axis<3?10:axis<6?radius[j]*Math.PI/180:radius[j]
    peaks.set(group[j],Math.max(peaks.get(group[j])??0,Math.abs(source[i])*unitMM))
  }
  // Limit damping to four parts per million and reduce it further on
  // long strokes. The nominal change per component stays below 0.00008 mm
  // before float rounding. Whole poses are checked separately.
  const gain=group.map(key=>1-4e-6/(1+(peaks.get(key)??0)/20))
  const values=source.slice()
  const summary={groups:peaks.size,changed:0,maxRelative:0}
  for(let i=0;i<values.length;i++){
    if(!source[i])continue
    values[i]*=gain[Math.floor(channels[i]/9)]
    if(!values[i])throw Error('Expression response underflow')
    if(values[i]!==source[i])summary.changed++
    summary.maxRelative=Math.max(summary.maxRelative,Math.abs(values[i]/source[i]-1))
  }
  return {values,summary}
}

export function installExpressionRefit({head,assets}){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  if(!face.petiteFrame||face.expressionRefit)throw Error('Expected a Petite rig without an expression refit')
  const span=face.parameters.jointValues
  if(span?.[0]!=='f4'||span[2]!==head.jointValues.length)throw Error('Invalid expression response span')
  const {values,summary}=refitExpression(head)
  if(!summary.changed)throw Error('No adjustable expression responses')
  const source=assets.get('face.student')
  const bytes=repack(face,source,source.subarray(0,face.layerBytes),{jointValues:values})
  face.expressionRefit={version:1,source:'fitted-rig'}
  assets.set('face.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return summary
}
