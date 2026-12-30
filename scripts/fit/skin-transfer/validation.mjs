import {logDelta} from './analysis.mjs'

// Re-render the candidate, including both held-out rig directions. The
// references only justify a colour comparison under the calibrated rig.
// Under additional lights check the *change* for direction and magnitude.
export function verifyResponse(study,views,baseline,candidate){
  const result={}
  for(const [index,angle] of ['front','left'].entries()){
    const render=views[angle].render
    if(baseline.length<3||baseline.length!==candidate.length||
       [...baseline,...candidate].some(frames=>frames[index]?.length!==render.length))
      throw Error('Supply both camera renders under the calibrated rig and two relights.')
    let before=0,after=0,pixels=0,changed=0,replay=0,mass=0,signal=0
    const relights=baseline.slice(1).map(()=>({dot:0,power:0}))
    study[angle].reviewSamples(study.fused.map,(j,w,l,r,b)=>{
      const delta=logDelta(candidate[0][index],baseline[0][index],j)
      const goal=[l,r,b]
      mass+=w
      pixels++
      if(delta.some(v=>Math.abs(v)>.015))changed++
      for(let c=0;c<3;c++){
        replay+=w*(baseline[0][index][j+c]-render[j+c])**2
        before+=w*goal[c]**2
        after+=w*(goal[c]-delta[c])**2
        signal+=w*delta[c]**2
      }
      for(let i=0;i<relights.length;i++){
        const d=logDelta(candidate[i+1][index],baseline[i+1][index],j)
        for(let c=0;c<3;c++){
          relights[i].dot+=w*delta[c]*d[c]
          relights[i].power+=w*d[c]**2
        }
      }
    })
    const checks=relights.map(({dot,power})=>{
      const cosine=dot/Math.sqrt(signal*power||1),gain=Math.sqrt(power/(signal||1))
      return {cosine,gain,pass:cosine>.35&&gain>.25&&gain<3}
    })
    const replayRms=mass?Math.sqrt(replay/(3*mass)):null
    const rms=s=>mass?Math.sqrt(s/(3*mass)):null
    result[angle]={pixels,changed,replayRms,before:rms(before),after:rms(after),relights:checks,
      pass:changed>=8&&replayRms<=1&&after<before&&checks.every(c=>c.pass)}
  }
  return {...result,pass:result.front.pass&&result.left.pass}
}
