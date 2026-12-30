import {lipSamples} from './study.mjs'
import {assess,lipVerdict,responseAt,solveField} from './field.mjs'
import {delta,ratios} from './chroma.mjs'
import {measureChromaProbes} from '../render-lab/chroma-probes.mjs'
import {parityStats} from '../render-lab/confidence.mjs'
import {guardOtherCamera} from './visibility.mjs'

const names=['front','left']
const required=['geometry','alignment','lighting','shader','sss','materials','shadow']

// The caller provides a fixed, verified render lab packet. Never recalculate
// the eyes, wet line, camera or lighting to help a colour solve.
export async function solveLipChroma({mesh,lab,passes,draw,probes}){
  const {settings,dimensions,gates,ready}=lab.report
  if(!ready||!required.every(n=>gates?.[n]===true))
    throw Error('Lip colour transfer needs an approved geometry and passed lighting study')
  if(!lab.report.normalBase?.hasMap)throw Error('Calibrate with the fitted normal map before lip transfer')
  const images={}
  for(const field of ['lit','noShadow','noScatter','specular'])
    images[field]=names.map(name=>passes[name][field])
  for(const [k,name] of names.entries()){
    const v=lab[name],parity=parityStats(images.lit[k],v.render)
    if(v.width!==dimensions.width||v.height!==dimensions.height||parity.meanByte>.35||parity.changedFraction>.005)
      throw Error('Lip probe images differ from the calibrated '+name+' view')
  }
  const sets=names.map((name,k)=>lipSamples(mesh,lab[name],k,images))
  guardOtherCamera(mesh,sets[0],sets[1])
  guardOtherCamera(mesh,sets[1],sets[0])
  const rows=sets.flatMap(s=>s.rows)
  const observed=probes??measureChromaProbes(draw,settings,dimensions)
  for(const row of rows)row.response=responseAt(row,observed)
  const {samples,report}=solveField(rows)
  report.excluded=sets.map(s=>s.excluded)
  report.seal=sets.map(s=>s.seal)
  report.probe={step:observed.step,parity:observed.parity,responsive:rows.filter(r=>r.response).length}
  report.method='Local log chroma, 1.5 mm held-out strips shared across cameras'
  const verify=frames=>{
    if(frames?.length!==2||frames.some(p=>p?.length!==4*dimensions.width*dimensions.height))
      throw Error('Expected two reopened lip views at the calibrated dimensions')
    const observed=assess(rows,r=>delta(r.target,ratios(frames[r.k],r.j)))
    return {...observed,...lipVerdict(observed)}
  }
  return {samples,report,verify}
}
