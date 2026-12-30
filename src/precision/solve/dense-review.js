import {performanceSettings} from '../../head/performance.js'
import {HEAD} from '../../head/archive.js'
import {denseMaskOptions,readDenseOptions} from './dense-options.js'
import {fitDense} from './dense-fit.js'
import {fitSamples,folded,regionalRegressions,validationStats} from './fit.js'
import {triangleChecks} from './head-detail.js'
import {modelGrid,overlap} from './head-volume.js'
import {contactSweep,sweep} from './expression-sweep.js'
import {headParts} from './head-parts.js'
import {measureSurface,point} from './surface.js'
export {denseMaskOptions,readDenseOptions}

const limits={through:{area:1,height:.15},lidGap:1,lipGap:1}

// The initial geometry fixes the reporting set. The solver can see the
// vertices, so the independent interpolation check uses triangle centres.
function surfaceReport(data,base,candidate,bvh,grid,flags){
  const nearest=measureSurface(bvh)
  const {samples,excludedSamples}=fitSamples(data,base,nearest)
  let normalWarnings=0
  function measure(p){
    return validationStats(samples.map(({i,name,hold,normal})=>{
      const hit=nearest(point(p,i))
      if(p===candidate&&hit.normal.dot(normal)<.25)normalWarnings++
      return {name,hold,distance:hit.distance}
    }))
  }
  const initial=measure(base),final=measure(candidate)
  if(!initial.All||initial.All.n!==final.All?.n)throw Error('No consistent facial samples. Check scan alignment.')
  const centres=triangleChecks(data,samples,nearest)
  const triangles={before:centres(base),after:centres(candidate)}
  if(final.All.mean>initial.All.mean+1e-6)flags.push('faceMeanIncreased')
  if(triangles.after.All?.mean>triangles.before.All?.mean+1e-6)flags.push('triangleMeanIncreased')
  let detail
  if(grid){
    const before=overlap(grid,modelGrid(data,base)),after=overlap(grid,modelGrid(data,candidate))
    if(before.valid&&(!after.valid||after.regions.All.iou<before.regions.All.iou-.001))flags.push('headVolumeRegressed')
    detail={before,after,triangles,passes:[]}
  }
  return {initial,final,normalWarnings,samples:samples.length,excludedSamples,
    regressions:regionalRegressions(initial,final),...(detail?{detail}:{triangles})}
}

// No slider solve, skull realignment or expression reset is written here.
// A preview always measures the quantized layer that reopening will decode.
export function reviewDense({data,rig,pose,head,bvh,grid,fidelity=false,age,restPositions=data.anchor},options={},say=()=>{}){
  const chosen=denseMaskOptions(rig,head,readDenseOptions(options))
  if(!!bvh===(chosen.offsetsMm!==undefined))throw Error('Choose either a registered scan or a supplied dense offset field')
  const base=pose(head).slice()
  say('Fitting the masked face surface…')
  const {head:result,report}=fitDense({data,rig,pose,head,bvh,...chosen,onStep:message=>{
    if(typeof message==='string')say(message)
  }})
  const candidate=pose(result).slice(),flags=[]
  if(candidate.length!==base.length||!candidate.every(Number.isFinite))throw Error('Invalid dense geometry')
  if(!report.applied)flags.push('noSafeChange')
  if(report.frameCheck?.status==='mismatch')flags.push('registrationMismatch')
  if(report.frameCheck?.status==='insufficient')flags.push('registrationUncertain')
  if(folded(data.triangles,base,candidate))flags.push('foldedSurface')
  for(const i of chosen.pins){
    const j=3*i
    if(Math.hypot(base[j]-candidate[j],base[j+1]-candidate[j+1],base[j+2]-candidate[j+2])>.000001){
      flags.push('movedPin')
      break
    }
  }
  // With a rejected frame there may be no shared surface at all. Preserve
  // the actionable preflight report instead of measuring an empty sample.
  const surface=bvh&&report.frameCheck?.status==='pass'?surfaceReport(data,base,candidate,bvh,grid,flags):{}
  say(report.applied?'Checking the baked face through blink and expression poses…':
    'Checking the unchanged head through blink and expression poses…')
  const state={engine:'epic',detail:{age},look:{faceFidelity:fidelity}}
  const evaluate=pose.evaluate??(h=>rig.apply({positions:restPositions},performanceSettings({...state,head:h})).head)
  const posed=pose.posed?h=>pose.posed(h).subarray(0,3*HEAD):h=>evaluate(h).anchor
  const motion=sweep(data.triangles,posed,head,result)
  if(motion.flags.length||motion.flaggedSteps||motion.worst.low||motion.worst.reversed)flags.push('motion')
  const jaw=sweep(data.triangles,posed,head,result,'jawOpen')
  if(jaw.flags.length||jaw.flaggedSteps||jaw.worst.low||jaw.worst.reversed)flags.push('jawMotion')
  const {teeth,layout}=evaluate(head)
  let contact=null
  if(teeth&&layout&&report.applied){
    say('Checking eyelid and mouth closure, inner surfaces and new skin intersections…')
    contact=contactSweep({data,rig,parts:headParts(data,rig),baseline:head,head:result,limits,evaluate})
    for(const {part} of contact.through)flags.push(/eyeball/.test(part)?'eyeThroughSkin':'mouthThroughSkin')
    for(const {region} of contact.closure)flags.push(region==='Lips'?'openLips':'openLids')
    if(contact.contacts.length)flags.push('skinContact')
  }
  const safetyFlags=[...new Set(flags)],accepted=safetyFlags.length===0
  return {head:accepted?result:head,candidate:result,accepted,report,flags:safetyFlags,review:{
    ...surface,contact,jaw:{...jaw,extraPoses:jaw.extraPoses.length},addedPoints:0,safetyFlags,motion:{...motion,extraPoses:motion.extraPoses.length}
  }}
}
