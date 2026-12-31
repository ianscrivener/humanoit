import {weld} from './pattern-weld.js'

export class TackError extends Error {}

export function validateTacks(pattern,contains){
  const {tacks}=pattern
  if(tacks===undefined)return
  if(!Array.isArray(tacks)||tacks.length>512)throw new TackError('Use up to 512 garment tacks.')
  const panels=new Map(pattern.panels.map(p=>[p.id,p]))
  for(const tack of tacks){
    for(const point of [tack?.a,tack?.b]){
      const panel=panels.get(point?.panel)
      if(!panel||![point.x,point.y].every(x=>Number.isFinite(x)&&Math.abs(x)<=50000)||!contains(panel,point))
        throw new TackError('Place each tack endpoint on its panel in draft coordinates.')
    }
    const {a,b,length=3,strength=1}=tack
    if(a.panel===b.panel&&a.x===b.x&&a.y===b.y)throw new TackError('Choose two distinct tack endpoints.')
    if(!Number.isFinite(length)||length<1||length>500||!Number.isFinite(strength)||strength<0||strength>1)
      throw new TackError('Use a tack length of 1–500 mm and strength of 0–1.')
  }
}

export function copyTacks(tacks){
  const point=({panel,x,y})=>({panel,x,y})
  return tacks.map(({a,b,length=3,strength=1})=>({a:point(a),b:point(b),length,strength}))
}

// Keep attachments in the panel's drafting frame when moving or cutting it.
export function attachmentPoints({pins,tacks=[],buttons=[]}){
  return tacks.length||buttons.length?[...pins,...tacks.flatMap(({a,b})=>[a,b]),...buttons]:pins
}

// Avoid sliver triangles at a boundary. A tack may share an edge sample,
// but must never split one side of a sewn edge independently.
export function edgeSample(points,boundary,p,spacing){
  let nearest=-1,best=(spacing*.1)**2
  for(let i=0,j=boundary-1;i<boundary;j=i++){
    const a=points[j],b=points[i],dx=b.x-a.x,dy=b.y-a.y
    const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)))
    const d=(p.x-a.x-t*dx)**2+(p.y-a.y-t*dy)**2
    if(d<best){best=d;nearest=t<.5?j:i}
  }
  return nearest
}

// Map draft marks to render vertices separately from the avatar pin set.
// Verify after sewing too, as transitive seam welds may merge either end.
export function bindTacks(pattern,mesh,vertices){
  if(!pattern.tacks?.length)return
  const {map,groups}=weld(mesh),seen=new Set()
  if(pattern.tacks.filter(t=>t.strength!==0).length>3*groups.length)
    throw new TackError('Too many tacks for this mesh. Reduce spacing or remove tacks.')
  mesh.tacks=pattern.tacks.map(({a,b,length=3,strength=1})=>{
    const i=vertices.get(a),j=vertices.get(b),x=map[i],y=map[j]
    if(x==null||y==null||x===y)
      throw new TackError('Tack endpoints must remain distinct after meshing and sewing. Move them apart or reduce spacing.')
    const pair=Math.min(x,y)*65536+Math.max(x,y)
    if(seen.has(pair))throw new TackError('Duplicate tack after sewing. Move endpoints apart or reduce spacing.')
    seen.add(pair)
    return [i,j,length*.001,strength]
  })
}
