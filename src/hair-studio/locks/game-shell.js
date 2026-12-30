import {BufferAttribute,BufferGeometry,Vector3} from 'three'
import {volume} from './game-core.js'

// Use the fitted game hair density, before decimation and UV seam splitting.
// Subdivide every cell around the same body diagonal. Each intersected edge
// owns one vertex, even where two tufts meet at an ambiguous cell face.
function closedSurface({w,b,d,h,data,origin,threshold}){
  const points=[],indices=[],cache=new Map(),plane=w*b
  const offsets=[0,1,w,w+1,plane,plane+1,plane+w,plane+w+1]
  const around=[1,3,2,6,4,5,1]
  const x=i=>i%w,y=i=>Math.floor(i/w)%b,z=i=>Math.floor(i/plane)
  function edge(a,c){
    const key=Math.min(a,c)*data.length+Math.max(a,c)
    const hit=cache.get(key)
    if(hit!==undefined)return hit
    const t=Math.max(.02,Math.min(.98,(threshold-data[a])/(data[c]-data[a])))
    const id=points.length/3
    points.push(x(a)*(1-t)+x(c)*t,y(a)*(1-t)+y(c)*t,z(a)*(1-t)+z(c)*t)
    cache.set(key,id)
    return id
  }
  const a=new Vector3(),u=a.clone(),v=a.clone(),dir=a.clone()
  function face(i,j,k){
    a.fromArray(points,i*3)
    u.fromArray(points,j*3).sub(a)
    v.fromArray(points,k*3).sub(a)
    if(u.cross(v).dot(dir)<0)indices.push(i,k,j)
    else indices.push(i,j,k)
  }
  const inside=[],outside=[]
  function polygon(vertices){
    inside.length=outside.length=0
    for(const i of vertices)(data[i]>=threshold?inside:outside).push(i)
    if(!inside.length||!outside.length)return
    const p=inside[0],q=outside[0]
    dir.set(x(q)-x(p),y(q)-y(p),z(q)-z(p))
    if(inside.length===1||outside.length===1){
      const [single,[i,j,k]]=inside.length===1?[p,outside]:[q,inside]
      face(edge(single,i),edge(single,j),edge(single,k))
    }else{
      const i=edge(p,q),j=edge(p,outside[1]),k=edge(inside[1],q),l=edge(inside[1],outside[1])
      face(i,j,k);face(k,j,l)
    }
  }
  for(let k=0;k<d-1;k++)for(let j=0;j<b-1;j++)for(let i=0;i<w-1;i++){
    const cell=i+j*w+k*plane,sign=data[cell]>=threshold
    if(offsets.every(o=>(data[cell+o]>=threshold)===sign))continue
    for(let m=0;m<6;m++)polygon([cell,cell+offsets[around[m]],cell+offsets[around[m+1]],cell+offsets[7]])
  }
  if(!indices.length)throw Error('No hair volume found. Check that the hairstyle has visible strands.')
  // Smooth the lattice without splitting edges or moving the live groom.
  const degree=new Uint16Array(points.length/3),sum=new Float64Array(points.length)
  for(const i of indices)degree[i]++
  for(const gain of [.45,.42,-.32,.4,-.25]){
    sum.fill(0)
    for(let k=0;k<indices.length;k++){
      const i=3*indices[k],j=3*indices[k%3===2?k-2:k+1]
      for(let c=0;c<3;c++)sum[i+c]+=points[j+c]
    }
    for(let i=0;i<points.length;i++)points[i]+=gain*(sum[i]/degree[Math.floor(i/3)]-points[i])
  }
  const result=new BufferGeometry()
  result.setAttribute('position',new BufferAttribute(Float32Array.from(points,(v,i)=>origin[i%3]+h*v),3))
  result.setIndex(indices)
  result.computeVertexNormals()
  return result
}

export function groomShell(fibers){
  if(!fibers?.out.length)throw Error('Finish fitting the hairstyle before exporting a shell.')
  return closedSurface(volume(fibers))
}

// The legacy crop and bun are surfaces, not strands. Give their crown,
// locks and roll a small thickness, skipping the transparent hairline.
export function classicShell(group){
  const meshes=[],p=new Vector3(),a=p.clone(),b=p.clone(),c=p.clone(),low=p.clone().setScalar(Infinity),high=low.clone().negate()
  group.traverseVisible(obj=>{
    if(!obj.isMesh||obj.material.transparent)return
    const {position}=obj.geometry.attributes
    meshes.push(obj.geometry)
    for(let i=0;i<position.count;i++){
      p.fromBufferAttribute(position,i)
      low.min(p);high.max(p)
    }
  })
  if(!meshes.length)return
  const h=Math.max(.002,high.distanceTo(low)/160),origin=low.addScalar(-4*h)
  const [w,rows,d]=high.sub(origin).toArray().map(n=>Math.ceil(n/h)+5)
  const data=new Float32Array(w*rows*d)
  function add(v){
    const x=(v.x-origin.x)/h,y=(v.y-origin.y)/h,z=(v.z-origin.z)/h
    for(let k=Math.floor(z)-1;k<=z+2;k++)for(let j=Math.floor(y)-1;j<=y+2;j++)for(let i=Math.floor(x)-1;i<=x+2;i++){
      const index=i+w*(j+k*rows)
      data[index]=Math.max(data[index],4-((x-i)**2+(y-j)**2+(z-k)**2))
    }
  }
  for(const {attributes:{position},index} of meshes){
    for(let i=0;i<(index?.count??position.count);i+=3){
      a.fromBufferAttribute(position,index?.getX(i)??i)
      b.fromBufferAttribute(position,index?.getX(i+1)??i+1)
      c.fromBufferAttribute(position,index?.getX(i+2)??i+2)
      const n=Math.max(1,Math.ceil(Math.max(a.distanceTo(b),a.distanceTo(c),b.distanceTo(c))/h))
      b.sub(a);c.sub(a)
      for(let j=0;j<=n;j++)for(let k=0;k<=n-j;k++)add(p.copy(a).addScaledVector(b,j/n).addScaledVector(c,k/n))
    }
  }
  return closedSurface({data,h,w,b:rows,d,origin:origin.toArray(),threshold:2})
}
