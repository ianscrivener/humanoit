// Compact control surfaces for template editing and jaw placement. Only the
// procedural dentition supplies samples. The portrait keeps its full detail.
import {buildDentition} from '../../src/head/dentition.js'

// Depth stations on the crown generator's 36 sections. Preserve the first
// incisal rim and the separate cusp table and shoulder on posterior teeth.
const bladeRows=[4,7,13,21,28,33]
const cuspRows=[5,10,15,18,21,25,30,34]
const cuffs=[
  {rows:49,angles:[0,4,9,14,18,23,26,31]},
  {rows:43,angles:[0,4,9,13,17,21,25,27,32]}
]

export function generateDental(){
  const {positions:source,crowns,arches}=buildDentition()
  const points=[],uv=[],triangles=[],pins=[]
  for(const [jaw,{gums,wall}] of arches.entries()){
    const first=points.length/3
    const [low,high]=jaw?[.62,.79]:[.83,.99]
    function sample(i){
      const id=points.length/3,n=id-first
      points.push(source[3*i],source[3*i+1],source[3*i+2])
      // Unique correspondence cells in two disjoint arch bands. These
      // coordinates survive vertex reordering in untextured OBJ templates.
      uv.push((n%56+.5)/56,low+(high-low)*(Math.floor(n/56)+.5)/30)
      return id
    }
    function face(a,b,c){
      if(a===b||b===c||a===c)return
      if(jaw)triangles.push(a,c,b)
      else triangles.push(a,b,c)
    }
    function quad(a,b,c,d){
      face(a,b,c)
      face(b,d,c)
    }
    // A single point at either end closes the shell without a seam.
    function bridge(a,b){
      const n=Math.max(a.length,b.length)
      for(let i=0;i<n;i++){
        quad(a[i%a.length],b[i%b.length],a[(i+1)%a.length],b[(i+1)%b.length])
      }
    }
    for(const {start,end} of crowns.slice(jaw*14,jaw*14+14)){
      const blade=end-start===1698
      if(!blade&&end-start!==1822)throw Error('Unexpected crown tessellation')
      const stride=blade?48:52
      const ring=j=>Array.from({length:12},(_,i)=>
        sample(end-1-(36-j)*stride+Math.round(i*stride/12)))
      const rows=blade?bladeRows:cuspRows
      let previous=ring(rows[0])
      if(blade){
        // Sample the middle of the thin cutting edge in five places.
        // Vertex zero is the centre of the generator's 23 by 7 tip grid.
        const mid=[previous[0]]
        for(let u=4;u<24;u+=4)mid.push(sample(start+(u===12?0:(u-1)*7+3)))
        mid.push(previous[6])
        for(let i=0;i<6;i++){
          quad(previous[(12-i)%12],mid[i],previous[11-i],mid[i+1])
          quad(mid[i],previous[i],mid[i+1],previous[i+1])
        }
      }else bridge([sample(start)],previous)
      for(let j=1;j<rows.length;j++){
        const next=ring(rows[j])
        bridge(previous,next)
        previous=next
      }
      bridge(previous,[sample(end-1)])
    }

    // Six 78-point blades and eight 98-point posterior crowns on each
    // arch, plus 394 upper and 389 lower gum samples, fill 3,287 slots.
    if(wall-gums!==447*36+2)throw Error('Unexpected gingival tessellation')
    const {rows,angles}=cuffs[jaw],start=points.length/3
    let previous=[sample(gums)]
    for(let j=1;j<=rows;j++){
      const offset=gums+1+(Math.round(j*448/(rows+1))-1)*36
      const next=angles.map(i=>sample(offset+i))
      bridge(previous,next)
      previous=next
    }
    bridge(previous,[sample(wall-1)])
    // Rigid controls live in the cuff, clear of editable incisal edges.
    pins.push([[-.024,.079],[.024,.079],[0,.114]].map(([x,z])=>{
      const y=jaw?1.526:1.55
      let best=Infinity,id
      for(let i=start;i<points.length/3;i++){
        const d=(points[3*i]-x)**2+(points[3*i+1]-y)**2+(points[3*i+2]-z)**2
        if(d<best){best=d;id=i}
      }
      return id
    }))
  }
  return {positions:Float32Array.from(points),uv:Float32Array.from(uv),triangles:Uint16Array.from(triangles),pins}
}
