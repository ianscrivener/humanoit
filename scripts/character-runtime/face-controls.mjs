import {controlRegions,projectControl,resolveFaceControls,views} from '../../src/character/face-controls.js'

// Measure the prior UI on the fitted head, then fit a coarse target in the
// most responsive sculpt region. Try the widest grid first and use the
// projection with the most clearance from the next surface sample. The
// second side and the depth coordinate are both solved from the new bind.
function fitTarget(regions,vertex,names){
  let region,sample,rows
  for(const [id,group] of regions){
    const samples=names.length===1?group.midline:group.paired
    const match=samples.find(s=>s.v===vertex)
    if(match&&(!sample||match.w>sample.w)){
      region=id;sample=match;rows=samples
    }
  }
  if(!sample)throw Error('Missing face control region')
  for(let grid=8;grid<=256;grid*=2){
    let best,margin=-1
    for(const [view,axes] of views){
      if(names.length===1&&view!=='profile')continue
      const at=axes.map(k=>Math.round(grid*sample.p[k])/grid)
      const result=projectControl(rows,view,at)
      if(result.match!==sample||result.next<=4*result.best)continue
      const gap=Math.sqrt(result.next)-Math.sqrt(result.best)
      if(gap>margin){best={names,region,view,at};margin=gap}
    }
    if(best)return best
  }
  throw Error('Cannot fit an unambiguous landmark for '+names[0])
}

export function installFaceControls({assets,head}){
  const spec=JSON.parse(assets.get('model.json')),card=spec.portrait
  if(card.faceControls!==undefined||card.surfaceMirror!==1||!Array.isArray(card.handles)||
    !Array.isArray(card.markers)||!Array.isArray(card.gauges))throw Error('Expected a fitted portrait with sampled controls')
  const regions=controlRegions(head,head.symmetry),targets=[]
  function fit(pairs){
    const ids=new Map(pairs.map(([name,v])=>[v,name]))
    if(ids.size!==pairs.length)throw Error('Overlapping face controls')
    for(const [v,name] of ids){
      const mate=head.symmetry.vertex(v)
      if(!ids.has(mate)||head.symmetry.vertex(mate)!==v)throw Error('Incomplete mirrored face controls')
      if(v===mate)targets.push(fitTarget(regions,v,[name]))
      else if(head.native[3*v]>head.native[3*mate])targets.push(fitTarget(regions,v,[name,ids.get(mate)]))
    }
  }
  fit(Object.entries(head.markers))
  fit(Object.entries(head.points))
  const limits=Object.fromEntries(card.handles.map(({id,limits})=>[id,limits]))
  const markers=card.markers.length,handles=card.handles.length
  delete card.markers
  delete card.handles
  delete card.gauges
  card.faceControls={version:1,landmarkCount:markers,targets,limits}
  const fitted=resolveFaceControls(head,{...card,symmetry:head.symmetry})
  for(const key of ['markers','points']){
    const before=Object.entries(head[key])
    if(before.length!==Object.keys(fitted[key]).length||before.some(([k,v])=>fitted[key][k]!==v))
      throw Error('Incompatible face control calibration')
  }
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {markers,handles,points:Object.keys(fitted.points).length,targets:targets.length}
}
