import {lashLayout} from '../../src/character/lash-layout.js'

// Remove redundant per-card tables only when the fitted surface recovers
// the same correspondence required by styles and legacy eyelash edits.
// The surface triangles, UVs and root driver sets remain source-derived.
export function installLashSupport({assets}){
  const spec=JSON.parse(assets.get('model.json'))
  const {layout,assetLashes,rootWeights}=spec.portrait
  if(layout.lashSurface!==undefined||!rootWeights||layout.lashVariation!==1)
    throw Error('Expected a fitted lash profile without surface reconstruction')
  const result=lashLayout(layout,assetLashes)
  for(const [key,values] of Object.entries(result)){
    const table=layout[key]
    if(!table||table.length!==values.length||!values.every((x,i)=>x===table[i]))
      throw Error('Incompatible lash surface '+key)
    delete layout[key]
  }
  layout.lashSurface=1
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {cards:result.stripCounts.length,points:result.strips.length}
}
