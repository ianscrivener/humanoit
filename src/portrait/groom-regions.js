// Eligible follicle positions live outside Three.js metadata and exported
// meshes. Keep erased sites searchable for restoration after save/reopen.
const sites=new WeakMap()
const cell=x=>Math.floor(x*125)
const key=(x,y,z)=>x+1024*y+1048576*z

export function groomSites(mesh,region,candidates){
  const grid=new Map()
  for(const point of candidates){
    const x=point.x??point[0],y=point.y??point[1],z=point.z??point[2]
    const id=key(cell(x),cell(y),cell(z))
    if(!grid.has(id))grid.set(id,[])
    grid.get(id).push(x,y,z)
  }
  sites.set(mesh,{region,grid})
}

function nearest(grid,[x,y,z],r,[a,b,c]=[x,y,z]){
  let best=Infinity
  const minX=cell(Math.min(a,x)-r),maxX=cell(Math.max(a,x)+r)
  const minY=cell(Math.min(b,y)-r),maxY=cell(Math.max(b,y)+r)
  const minZ=cell(Math.min(c,z)-r),maxZ=cell(Math.max(c,z)+r)
  const dx=a-x,dy=b-y,dz=c-z,len=dx*dx+dy*dy+dz*dz
  for(let i=minX;i<=maxX;i++)for(let j=minY;j<=maxY;j++)for(let k=minZ;k<=maxZ;k++){
    const points=grid.get(key(i,j,k))
    if(!points)continue
    for(let p=0;p<points.length;p+=3){
      const u=points[p]-x,v=points[p+1]-y,w=points[p+2]-z
      const t=len?Math.min(1,Math.max(0,(u*dx+v*dy+w*dz)/len)):0
      const d=(u-dx*t)**2+(v-dy*t)**2+(w-dz*t)**2
      if(d<best)best=d
    }
  }
  return best
}

export function groomRegions(face,point,radiusMm,selectedRegion='auto',previous){
  const hits=[],r=radiusMm*.001
  face?.traverse(obj=>{
    const site=sites.get(obj)
    if(!site)return
    const distance=nearest(site.grid,point,r,previous)
    if(distance<r*r)hits.push({region:site.region,distance})
  })
  hits.sort((a,b)=>a.distance-b.distance)
  const layers=hits.map(h=>h.region)
  if(selectedRegion==='fuzz'||layers.length<=1)return layers
  return layers.filter(layer=>layer!=='fuzz')
}
