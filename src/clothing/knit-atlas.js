import {BufferAttribute,Vector3} from 'three'
import {portableTangents} from '../rig/surface.js'

// Grain coordinates deliberately overlap. Grow contiguous patches on the
// unposed shell, separating sides and material slots before any projection.
// Each chart uses a signed axis so its triangles all wind counter-clockwise.
function faces(g,{ref,baseVertex}){
  const out=[],edges=new Map(),indices=g.index.array
  const p=new Vector3(),q=new Vector3(),r=new Vector3()
  const groups=g.groups.length?g.groups:[{start:0,count:indices.length,materialIndex:0}]
  for(const {start,count,materialIndex:slot} of groups){
    for(let i=start;i<start+count;i+=3){
      const ids=[indices[i],indices[i+1],indices[i+2]]
      const base=ids.map(id=>baseVertex[id])
      p.fromArray(ref,3*base[0]);q.fromArray(ref,3*base[1]);r.fromArray(ref,3*base[2])
      const side=p.x+q.x+r.x<0
      const normal=q.sub(p).cross(r.sub(p)),area=normal.length()
      if(!Number.isFinite(area)||!area)throw Error('Invalid rest triangle in the fitted surface.')
      const f={i,ids,base,side,slot,area,normal:normal.normalize().toArray(),neighbors:[]}
      out.push(f)
      for(let k=0;k<3;k++){
        const a=base[k],b=base[(k+1)%3],key=Math.min(a,b)*baseVertex.length+Math.max(a,b)
        const other=edges.get(key)
        if(!other)edges.set(key,f)
        else if(side===other.side&&slot===other.slot){
          f.neighbors.push(other)
          other.neighbors.push(f)
        }
      }
    }
  }
  return out.sort((a,b)=>b.area-a.area)
}

// Separating axes for two projected triangles. A shared edge is legal,
// interior overlap is not. Test in metres, independently of texture size.
function separated(p,q){
  for(let i=0;i<3;i++){
    const j=(i+1)%3,x=p.x[i],y=p.y[i],dx=p.x[j]-x,dy=p.y[j]-y
    let k=0
    while(k<3&&dx*(q.y[k]-y)-dy*(q.x[k]-x)<=1e-16)k++
    if(k===3)return true
  }
  return false
}

function charts(faces,ref){
  const charts=[]
  for(const seed of faces){
    if(seed.chart)continue
    const n=seed.normal.map(Math.abs),axis=n.indexOf(Math.max(...n)),sign=Math.sign(seed.normal[axis])
    const u=(axis+1)%3,v=(axis+2)%3
    const chart={faces:[],left:Infinity,bottom:Infinity,right:-Infinity,top:-Infinity}
    const grid=new Map(),queue=[seed]
    for(let j=0;j<queue.length;j++){
      const f=queue[j]
      if(f.chart||f.tried===chart||sign*f.normal[axis]<.45)continue
      f.tried=chart
      f.x=f.base.map(id=>sign*ref[id*3+u])
      f.y=f.base.map(id=>ref[id*3+v])
      const l=Math.min(...f.x),r=Math.max(...f.x),b=Math.min(...f.y),t=Math.max(...f.y)
      // Local grid avoids comparing every pair on a long leg panel.
      const cells=[]
      let overlaps=false
      for(let x=Math.floor(l*64);x<=r*64&&!overlaps;x++)for(let y=Math.floor(b*64);y<=t*64;y++){
        const key=x*4096+y
        let bucket=grid.get(key)
        if(!bucket)grid.set(key,bucket=[])
        if(bucket.some(old=>!separated(old,f)&&!separated(f,old))){overlaps=true;break}
        cells.push(bucket)
      }
      // A folded surface starts another chart when its seed is reached.
      if(overlaps)continue
      for(const bucket of cells)bucket.push(f)
      chart.left=Math.min(chart.left,l);chart.right=Math.max(chart.right,r)
      chart.bottom=Math.min(chart.bottom,b);chart.top=Math.max(chart.top,t)
      chart.faces.push(f)
      f.chart=chart
      queue.push(...f.neighbors)
    }
    chart.width=chart.right-chart.left
    chart.height=chart.top-chart.bottom
    charts.push(chart)
  }
  return charts.sort((a,b)=>b.height-a.height)
}

// Fit padded shelves at a common texel density. Padding is part of each
// rectangle, including both sides of every join between shelves.
function pack(charts,size,pad){
  function place(scale){
    let x=0,y=0,row=0
    for(const c of charts){
      const w=Math.max(1,Math.ceil(c.width*scale))+2*pad,h=Math.max(1,Math.ceil(c.height*scale))+2*pad
      if(x+w>size){y+=row;row=x=0}
      if(w>size||y+h>size)return false
      c.x=x+pad;c.y=y+pad
      row=Math.max(row,h);x+=w
    }
    return true
  }
  if(!charts.length||!place(0))throw Error('The fitted surface cannot fit this atlas. Increase texture resolution.')
  let lo=0,hi=size/charts[0].height
  for(let i=0;i<20;i++){
    const mid=(lo+hi)/2
    if(place(mid))lo=mid
    else hi=mid
  }
  place(lo)
  return lo
}

// Produce a split mesh and retain the original indices for sampling the
// grain and damage. The caller supplies an export copy, never the live shell.
export function knitAtlas(g,shell,size){
  const pad=Math.max(2,Math.min(8,size>>9))
  const triangles=faces(g,shell),panels=charts(triangles,shell.ref),scale=pack(panels,size,pad)
  const uv=[],vertices=[],indices=new Array(g.index.count)
  for(const chart of panels){
    const split=new Map()
    for(const f of chart.faces)for(let i=0;i<3;i++){
      const src=f.ids[i]
      if(!split.has(src)){
        split.set(src,vertices.length)
        vertices.push(src)
        // Validate and sample the actual Float32 coordinates written to glTF.
        uv.push(Math.fround((chart.x+(f.x[i]-chart.left)*scale)/size),
          Math.fround((chart.y+(f.y[i]-chart.bottom)*scale)/size))
      }
      const dst=split.get(src)
      indices[f.i+i]=dst
      f.x[i]=uv[dst*2]*size;f.y[i]=uv[dst*2+1]*size
    }
  }
  for(const [name,a] of Object.entries(g.attributes)){
    if(!['position','normal','skinIndex','skinWeight'].includes(name)){
      g.deleteAttribute(name)
      continue
    }
    const data=new a.array.constructor(vertices.length*a.itemSize)
    for(let i=0;i<vertices.length;i++)for(let j=0;j<a.itemSize;j++)data[i*a.itemSize+j]=a.array[vertices[i]*a.itemSize+j]
    g.setAttribute(name,new BufferAttribute(data,a.itemSize,a.normalized))
  }
  g.setIndex(indices)
  g.setAttribute('uv',new BufferAttribute(new Float32Array(uv),2))
  portableTangents(g)
  return {triangles,pad}
}

// Use the source attributes at the same barycentric point as the viewport.
// Include sub-pixel slivers, then dilate complete texels (including zero
// alpha ones) so neighboring islands cannot bleed through linear filtering.
export function rasterKnit({triangles,pad},size,planes,prepare,shade){
  const filled=new Uint8Array(size*size)
  for(const f of triangles){
    const [x0,x1,x2]=f.x,[y0,y1,y2]=f.y
    const dx=x1-x0,dy=y1-y0,ex=x2-x0,ey=y2-y0
    const det=dx*ey-dy*ex
    if(!(det>0))throw Error('Invalid stocking atlas projection.')
    const bx=ey/det,by=-ex/det,cx=-dy/det,cy=dx/det
    const aEdge=.5*(Math.abs(bx+cx)+Math.abs(by+cy))
    const bEdge=.5*(Math.abs(bx)+Math.abs(by)),cEdge=.5*(Math.abs(cx)+Math.abs(cy))
    prepare(f,bx,by,cx,cy)
    const left=Math.floor(Math.min(x0,x1,x2)),right=Math.floor(Math.max(x0,x1,x2))
    const bottom=Math.floor(Math.min(y0,y1,y2)),top=Math.floor(Math.max(y0,y1,y2))
    for(let y=bottom;y<=top;y++)for(let x=left;x<=right;x++){
      let b=(x+.5-x0)*bx+(y+.5-y0)*by,c=(x+.5-x0)*cx+(y+.5-y0)*cy,a=1-b-c
      if(a< -aEdge||b< -bEdge||c< -cEdge)continue
      const k=y*size+x
      if(a<0||b<0||c<0){
        if(filled[k])continue
        a=Math.max(0,a);b=Math.max(0,b);c=Math.max(0,c)
        const total=a+b+c
        a/=total;b/=total;c/=total
      }
      shade(k*4,a,b,c)
      filled[k]=1
    }
  }
  const buffers=planes.map(p=>new Uint32Array(p.buffer))
  let next=[]
  function grow(k,step){
    for(let j=k-size;j<=k+size;j+=size)for(let i=j-1;i<=j+1;i++){
      if(filled[i]!==0)continue
      for(const buffer of buffers)buffer[i]=buffer[k]
      filled[i]=step+1
      next.push(i)
    }
  }
  if(pad>=1)for(let k=0;k<filled.length;k++)if(filled[k]===1)grow(k,1)
  for(let step=2;step<=pad&&next.length;step++){
    const front=Int32Array.from(next).sort()
    next=[]
    for(const k of front)grow(k,step)
  }
}
