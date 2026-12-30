import {clamp,smooth} from '../math/mesh.js'
import {bindPreview,preview,guideBundles,smoothPath,samples,radii,restore,publish} from './leg-bundles.js'
import {boundary} from './leg-boundary.js'
import {route} from './leg-routing.js'
import {partitioner} from './leg-partition.js'

// Residual compression: move towards the centroid of the free radial
// sectors (area ~ r², first moment ~ r³). Regularize along the strand,
// leaving its endpoints and the distal foot on their original guides.
function redistribute(b,length,weight){
  const loss=Math.max(0,1-b.output.volumeRatio)
  // Well-filled neighbours can yield some space. The multiplier here
  // controls a separating plane; it is not a measurement in pascals.
  if(loss<=.004){
    const spare=clamp(1-b.gain/b.space,0,.55)
    b.pressure=Math.max(b.bias*.52,b.pressure*(1-.60*spare*weight))
  }
  for(const n of b.nodes){
    let sum=0
    n.move.setScalar(0)
    for(let i=0;i<n.r.length;i++){
      const r=n.r[i]
      n.move.addScaledVector(n.rays[i],r**3)
      sum+=r*r
    }
    const active=clamp((-n.u/length-.045)/.14,0,1)
    if(sum)n.move.multiplyScalar(active*Math.min(1,.34*weight+7*loss)*.8/sum)
  }
  for(const path of b.paths){
    for(const n of path)n.shift.addVectors(n.at,n.move)
    // Regularize the bulky central section more than the narrow tendons
    // and attachments. Endpoint smoothing would pull them through a turn.
    smoothPath(path,'shift','target',5,true)
    for(let i=1;i<path.length-1;i++){
      const n=path[i]
      const u=smooth(.004,.009,n.radius)*smooth(.075,.20,-n.u/length)*smooth(.85,.7,-n.u/length)
      n.at.addScaledVector(n.move,.5).addScaledVector(path[i-1].move,.25).addScaledVector(path[i+1].move,.25)
      n.at.lerp(n.shift,u*weight)
    }
  }
  // A deep fold can close the proximal corridor before soleus widens.
  // Release the remaining radial allowance only for a strand under load.
  b.space=Math.min(2.45,b.space*(1+.6*loss))
  b.pressure=Math.min(b.bias*3,b.pressure*(1+1.12*loss))
}

// The registered atlas remains the driver. Only the inspection surface
// is replaced. Never feed this geometry back into the contact forces.
export function bindSheaths(bindings,basis,skin,faces,register){
  const bundles=guideBundles(bindings,basis)
  if(!bundles.length)return
  const field=boundary(bindings,faces,skin,basis),length=basis.length
  const paths=bundles.flatMap(t=>t.paths),nodes=bundles.flatMap(t=>t.nodes)
  const partition=partitioner(nodes,paths,field)
  function fit(){
    radii(bundles,length)
    partition()
    restore(bundles)
  }
  samples(bundles,length,true,basis)
  route(nodes,paths,field,true,length)
  fit()
  for(const b of bundles){
    b.link.shell={output:b.shown}
    const ratio=b.output.volumeRatio
    b.bias=clamp(b.gain/(1.12*ratio*ratio),.9,3)
    b.reserve=Math.min(2.2,Math.max(b.gain+.16,-b.nodes[0].u>.88*length?1.82:1.58))
  }
  // Yield between the expensive stages. Always start from this pose's
  // material guides, never from a previous frame or a partial result.
  function* solve(world,posedSkin,prepare){
    if(prepare)prepare()
    samples(bundles,length,false,world)
    field.update(posedSkin,world)
    yield
    route(nodes,paths,field,false,length)
    yield
    const load=smooth(.015,.09,field.spread/length)
    for(const b of bundles){
      b.pressure=b.bias
      b.space=b.reserve+load*(2.45-b.reserve)
    }
    fit()
    // A normal stride needs no further pass when every target is met.
    // Cap the work for extreme folds; report any unresolved deficit.
    for(let i=0;i<18;i++){
      const worst=Math.min(...bundles.map(b=>b.output.volumeRatio))
      if(worst>=.996)break
      yield
      const weight=smooth(.996,.955,worst)
      for(const b of bundles)redistribute(b,length,weight)
      fit()
    }
    publish(bundles,world)
  }
  let pending
  function settle(){
    if(pending?.next().done)pending=null
    return !pending
  }
  function update(world,posedSkin){
    pending=solve(world,posedSkin)
    while(!settle()){} // synchronous calibration and direct geometry checks
  }
  update(basis,skin)
  if(!register)return update
  bindPreview(bundles,basis,register)
  // The renderer reuses the skin array. Keep only the latest pose. Replacing
  // the generator also cancels an unfinished fit, even mid-redistribution.
  const held=new Float32Array(skin.length)
  function live(world,posedSkin,pose,measure){
    held.set(posedSkin)
    pending=solve(world,held,()=>{
      for(const b of bundles)pose(b.link,held)
      measure()
    })
    preview(bundles,world,link=>pose(link,held))
    partition(true)
    restore(bundles,true)
    publish(bundles,world,true)
  }
  return Object.assign(update,{live,settle})
}
