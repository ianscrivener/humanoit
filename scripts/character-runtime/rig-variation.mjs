import {createHash} from 'node:crypto'
import {readArray} from '../../src/character/arrays.js'

// Private, opt-in variation of the existing rig. Its provenance, hierarchy,
// skinning and expression responses stay the same. Sample once per left/right
// pair at conversion time so reloading or playing a clip cannot add motion.
const limits={body:0.01,face:0.002} // millimetres
const amplitude=key=>createHash('sha256').update('petite-pivot-1/'+key).digest().readUInt32LE()/2**31-1

// Body rest points are absolute metres. Face translations are centimetres
// relative to the parent. Read all directions from the unmodified bind to
// prevent accumulation along the chain. Only facial leaves may move.
export function varyPivots(data,points,face){
  const {jointNames,parents}=data
  const locked=face?new Set(parents):new Set([
    ...data.dependent.map(([joint])=>joint),...data.surface.map(([,joint])=>joint)
  ])
  const stride=face?9:3,mm=face?10:1000,limit=face?limits.face:limits.body
  if(points.length!==stride*jointNames.length||parents.length!==jointNames.length||
     !points.every(Number.isFinite))throw Error('Invalid rig dimensions')
  const source=points.slice()
  const stats={changed:0,maxMM:0}
  for(const [left,name] of jointNames.entries()){
    const match=face?/^FACIAL_L_((?:12IPV_)?(?:Temple|Forehead|Cheek|Chin|Nose|Brow)\w*)$/.exec(name):
      /^(lowerarm|thigh|calf|(?:thumb|index|middle|ring|pinky)_(?:metacarpal|01|02|03))_l$/.exec(name)
    if(!match)continue
    const right=jointNames.indexOf(face?'FACIAL_R_'+match[1]:match[1]+'_r')
    if(right<0||locked.has(left)||locked.has(right))continue
    const pair=[left,right].map(j=>{
      const offset=stride*j,p=parents[j]
      const vector=[0,1,2].map(k=>source[offset+k]-(face?0:source[stride*p+k]))
      return {offset,vector,length:Math.hypot(...vector)}
    })
    // A short finger or brow bone needs less drift than a leg. Reserve
    // headroom for float32 rounding when the local bind is composed.
    const distance=amplitude(match[1])*Math.min(.8*limit/mm,...pair.map(v=>v.length*.0001))
    if(!distance)continue
    for(const {offset,vector,length} of pair){
      const delta=vector.map((v,k)=>{
        const i=offset+k
        points[i]=source[i]+distance*v/length
        return points[i]-source[i]
      })
      const movement=mm*Math.hypot(...delta)
      if(!(movement<=limit))throw Error('Pivot exceeded variation limit')
      if(movement)stats.changed++
      stats.maxMM=Math.max(stats.maxMM,movement)
    }
  }
  return stats
}

export function varyRig({assets,body,head}){
  const spec=JSON.parse(assets.get('model.json'))
  if(Object.hasOwn(spec,'rigVariation'))throw Error('Start with the original preview. This rig already has a variation.')
  const calibration=Buffer.from(assets.get('calibration.bin')),face=Buffer.from(assets.get('face.student'))
  const bodyStats=varyPivots(body,readArray(calibration,spec.geometry.bindJoints),false)
  const faceStats=varyPivots(head,readArray(face,spec.face.parameters.bindLocal),true)
  if(!bodyStats.changed||!faceStats.changed)throw Error('Expected adjustable body and face pivots')
  spec.rigVariation={version:1,source:'fitted-rig',limitsMM:limits}
  assets.set('calibration.bin',calibration)
  assets.set('face.student',face)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {body:bodyStats,face:faceStats}
}
