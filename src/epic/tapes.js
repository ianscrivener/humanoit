export {sampleMeasurements as tapeSamples} from './sampling.js'

export function namedTapes({samples,values}){
  return {waist:{samples:samples[4],cm:values[4]},hips:{samples:samples[7],cm:values[7]}}
}

export function samplePoints(tape,p,scale=1) {
  const values=new Float32Array(3*tape.length)
  let shift=0
  for(const sample of tape) {
    const [i,j,k,a,b,c]=sample
    for(let q=0;q<3;q++)values[shift++]=(p[3*i+q]*a+p[3*j+q]*b+p[3*k+q]*c)*scale
  }
  return values
}

export function readMeasures(data,samples,p,raw) {
  return data.contours.map((def,i)=>{
    if(def.type==='Semantic'){
      let score=0
      for(let j=0;j<raw.length;j++)score+=def.weights[j]*raw[j]
      return score
    }
    const pts=samplePoints(samples[i],p)
    if(def.type==='Axis')return pts[4]-pts[1]
    let length=0
    for(let q=3;q<pts.length;q+=3)length+=Math.hypot(pts[q]-pts[q-3],pts[q+1]-pts[q-2],pts[q+2]-pts[q-1])
    return length
  })
}
