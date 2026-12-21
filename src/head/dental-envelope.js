import {buildDentition} from './dentition.js'
import {posedJaws} from './dental-frame.js'

// Reuse the solved arches between the lip contact pass and the portrait.
// Keep the last identity per layout. Pose and shading never change this mesh.
const cache=new WeakMap()
export function restDentition(head){
  const {layout,dentition}=head
  const entry=cache.get(layout)??{sculpt:{}}
  const {templateCrown,...controls}=dentition??{}
  const key=JSON.stringify(controls)
  if(entry.key!==key||entry.templateCrown!==templateCrown){
    entry.shape=buildDentition(dentition,entry.sculpt)
    entry.key=key
    entry.templateCrown=templateCrown
    cache.set(layout,entry)
  }
  return entry.shape
}

// Keep the outward-facing surface of each arch at half-mm spacing.
// Reduce in the rest frame so jaw rotation never changes sample selection.
const surfaces=new WeakMap()
function contactSamples(shape){
  if(surfaces.has(shape))return surfaces.get(shape)
  const p=shape.positions
  const rows=shape.arches.map(({start,wall})=>{
    const ids=new Int32Array(160*128).fill(-1)
    for(let j=3*start;j<3*wall;j+=3){
      if(p[j+2]<.082)continue
      const x=Math.round(2000*p[j])+80,y=Math.round(2000*(p[j+1]-1.536))+64
      const k=y*160+x
      if(ids[k]===-1||p[j+2]>p[ids[k]+2])ids[k]=j
    }
    return ids.filter(j=>j>=0)
  })
  surfaces.set(shape,rows)
  return rows
}

// In the local head frame (metres), index the posed surfaces in 2.5 mm
// cells. The cells only select candidates. Measure against the actual
// coordinates to avoid visible steps as the lips slide across a tooth.
// Passing scratch reuses the storage until the next pose. Standalone
// callers keep independently queryable envelopes even across jaw changes.
export function dentalEnvelope(head,scratch={}){
  if(!head?.teeth||head.layout?.jaws?.length!==2)return ()=>-Infinity
  const shape=restDentition(head),p=shape.positions
  const jaws=posedJaws(head,head.teeth,shape)
  const rows=contactSamples(shape),count=rows[0].length+rows[1].length
  const width=40,height=48
  const cells=scratch.cells??=new Int32Array(width*height)
  const front=scratch.front??=new Float32Array(width*height)
  if(!scratch.next||scratch.next.length<count){
    scratch.samples=new Float32Array(count*3)
    scratch.next=new Int32Array(count)
  }
  const {samples,next}=scratch
  cells.fill(-1);front.fill(-Infinity)
  let n=0
  for(const [i,ids] of rows.entries()){
    const m=jaws[i].elements
    for(const j of ids){
      const x=p[j],y=p[j+1],z=p[j+2]
      const px=m[0]*x+m[4]*y+m[8]*z+m[12]
      const py=m[1]*x+m[5]*y+m[9]*z+m[13]
      const a=Math.floor(400*px)+20,b=Math.floor(400*py)-580
      if(a<0||a>=width||b<0||b>=height)continue
      samples[n]=px
      samples[n+1]=py
      samples[n+2]=m[2]*x+m[6]*y+m[10]*z+m[14]
      const cell=a+b*width
      front[cell]=Math.max(front[cell],samples[n+2])
      next[n/3]=cells[cell]
      cells[cell]=n
      n+=3
    }
  }
  return (x,y,minimum=-Infinity)=>{
    const a=Math.floor(400*x)+20,b=Math.floor(400*y)-580
    if(a<1||a>=width-1||b<1||b>=height-1)return -Infinity
    // A sample's contact depth never exceeds its own z. Skip an entire
    // cell when even its most anterior crown cannot reach this lip.
    let z=minimum
    for(let i=b-1;i<=b+1;i++)for(let k=a-1;k<=a+1;k++){
      const cell=k+i*width
      if(front[cell]<=z)continue
      // Use the closest possible point in this cell as a conservative
      // depth bound. Include float32 rounding of the sample coordinates.
      const u=Math.max(0,Math.abs(x-(k-19.5)*.0025)-.0012502)
      const v=Math.max(0,Math.abs(y-(i+580.5)*.0025)-.0012502)
      if(front[cell]-1000*(u*u+v*v)<=z)continue
      for(let j=cells[cell];j>=0;j=next[j/3]){
        if(samples[j+2]<=z)continue
        const dx=x-samples[j],dy=y-samples[j+1],d2=dx*dx+dy*dy
        // A rounded contact patch interpolates between surface samples,
        // losing 0.06 mm of depth at 0.25 mm from the nearest point.
        if(d2<.00000625)z=Math.max(z,samples[j+2]-1000*d2)
      }
    }
    return z>minimum?z:-Infinity
  }
}
