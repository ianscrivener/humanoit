import {HEAD} from '../../head/archive.js'
import {point} from './surface.js'
import {validationStats} from './fit.js'
import {refinePoints} from './refine-points.js'
import {modelGrid,overlap} from './head-volume.js'

// Sample the vault independently of the facial crop. The baseline fixes the
// locations and split. Reject the neck, ears and the front of the face. The
// sides sit between the crown and the ear roots, where temple and face width
// controls also move the skull.
export function vaultSamples(data){
  const samples=[],seen=new Set()
  for(let i=0;i<HEAD;i++){
    const u=point(data.anchor,i)
    const name=u.y>63?'Crown':u.y> -43&&u.z< -105?'Back':u.y>4&&Math.abs(u.x)>48&&u.z<30?'Sides':null
    if(!name)continue
    const bin=u.toArray().map(v=>Math.floor(v/5)).join('/')
    if(seen.has(bin))continue
    seen.add(bin)
    u.z+=48
    samples.push({name,i,normal:u.normalize(),hold:samples.length%5===2})
  }
  return samples
}

// Triangle centres check interpolation independently of the solved vertices.
// Keep separate upper/lower lip bands and report absolutely all selected points.
export function triangleChecks(data,samples,nearest){
  const labels=new Map(samples.map(s=>[s.i,s.name]))
  const rows=[],t=data.triangles
  for(let j=0;j<t.length;j+=3){
    const a=t[j],b=t[j+1],c=t[j+2]
    if(Math.max(a,b,c)>=HEAD)continue
    let name=labels.get(a)??labels.get(b)??labels.get(c)
    if(!name)continue
    if(name==='Lips'){
      const y=(point(data.anchor,a).y+point(data.anchor,b).y+point(data.anchor,c).y)/3
      name=y< -66?'Lower lip band':'Upper lip band'
    }
    rows.push({a,b,c,name})
  }
  return p=>validationStats(rows.map(({a,b,c,name})=>{
    const center=point(p,a).add(point(p,b)).add(point(p,c)).multiplyScalar(1/3)
    return {name,hold:true,distance:nearest(center).distance}
  }))
}

export function detailFit(args,grid,say=()=>{}){
  const {data,pose,sampleHead}=args
  let head=args.head
  const volume=p=>overlap(grid,modelGrid(data,p))
  const start=pose(sampleHead).slice()
  const before=volume(start)
  const passes=[]
  for(const mode of args.inspect?[]:['vault','fine']){
    say(mode==='vault'?'Checking crown and rear volume…':'Fitting smaller jaw and cheek patches…')
    if(mode==='vault'&&!before.valid){
      passes.push({mode,accepted:false,reason:'Incomplete volume. Inspect the uncut scan.',added:0})
      continue
    }
    const result=refinePoints({...args,head,mode,vault:mode==='vault'?vaultSamples(data):null})
    const {accepted,reason,added}=result.report
    if(accepted){
      const a=volume(pose(head)),b=volume(pose(result.head))
      if(a.valid&&(!b.valid||b.regions.All.iou<a.regions.All.iou-.0001||
        mode==='vault'&&b.regions.All.iou<=a.regions.All.iou)){
        passes.push({mode,accepted:false,reason:'Volume check failed',added:0})
        continue
      }
      head=result.head
    }
    passes.push({mode,accepted,reason,added})
  }
  return {head,passes,before,after:volume(pose(head))}
}
