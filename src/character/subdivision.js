import {auditMesh} from './audit-mesh.js'
import {chooseDiagonals} from '../../services/character-body/geometry.mjs'

export function subdivide(parents,starts){
  if(starts&&starts.length!==parents.length)throw Error('Invalid corner order length')
  const quads=new Uint32Array(4*parents.reduce((n,p)=>n+p.corners.length,0))
  let offset=0
  for(const [id,{center,corners,mids}] of parents.entries()){
    const n=corners.length,first=starts?starts[id]:0
    if(first>=n)throw Error('Invalid starting corner at '+id)
    for(let k=0;k<n;k++){
      const i=(first+k)%n
      const face=[corners[i],mids[i],center,mids[(i+n-1)%n]]
      for(let j=0;j<4;j++)quads[offset++]=face[(j+4-(n===4?k:0))%4]
    }
  }
  return quads
}

export function assemble({base,baseIndex},parents,starts){
  const quads=subdivide(parents,starts)
  const counts=auditMesh(base.length/3,quads.map(i=>baseIndex[i]))
  const diagonal=chooseDiagonals(base,quads,baseIndex)
  return {quads,diagonal,counts}
}
