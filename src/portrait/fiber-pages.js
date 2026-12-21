import {Box3,Sphere,Vector3} from 'three'
import {previewIndexBuffer} from '../clothing/preview-index.js'

// The pose textures also feed the optical field, including out-of-view
// casters. Page the color index stream only. Its original vertex numbers
// are the station addresses in both shaders. Keep transparency order.
const pageRoots=128,maxIndices=2**21
const cache=new WeakMap()

function clusters(pose,brow,stride,count){
  const {groomBindings,groomPath,groomSkin}=pose.uniforms
  const path=groomPath.value.image.data,skin=groomSkin.value.image.data
  const bindings=brow?path:groomBindings.value.image.data
  const groups=[],cells=new Map(),rootCell=new Uint16Array(count)
  const scale=brow?200:100 // 5 mm brow cells, 10 mm lower-face cells
  for(let i=0;i<count;i++){
    const start=brow?12*i*stride:12*i
    const j=4*bindings[start]
    const key=Math.floor(skin[j]*scale)+1024*Math.floor(skin[j+1]*scale)+1048576*Math.floor(skin[j+2]*scale)
    let cell=cells.get(key)
    if(!cell){
      if(groups.length===65536)return
      cell={id:groups.length,ids:new Set(),sphere:new Sphere(),extent:0,count:0}
      cells.set(key,cell)
      groups.push(cell)
    }
    rootCell[i]=cell.id
    cell.count++
    // Brow knots can cross onto another skin triangle. Other ribbons
    // use one root frame, with the complete path rotating in that frame.
    for(let k=start,end=start+12*(brow?stride:1);k<end;k+=12){
      const u=bindings[k+4],v=bindings[k+5]
      if(u<-.0001||v<-.0001||u+v>1.0001)return
      cell.ids.add(4*bindings[k]).add(4*bindings[k+1]).add(4*bindings[k+2])
    }
    // The clearance solve can straighten a bent shaft. Bound its arc
    // length, not just the resting distance between root and tip.
    const arc=brow?0:bindings[start+10]*(stride-1)
    if(arc>0){
      cell.extent=Math.max(cell.extent,arc*arc)
      continue
    }
    for(let s=i*stride;s<(i+1)*stride;s++){
      const m=brow?12*s:8*s,k=brow?m+6:m
      const x=path[k],y=path[k+1],z=path[brow?m+11:m+2]
      cell.extent=Math.max(cell.extent,x*x+y*y+z*z)
    }
  }
  for(const cell of groups){
    cell.ids=Uint32Array.from(cell.ids)
    cell.extent=Math.sqrt(cell.extent)
  }
  return {groups,rootCell,skin}
}

const box=new Box3(),point=new Vector3()
function refit(grid,pose){
  const scale=pose.uniforms.groomScale.value
  for(const group of grid.groups){
    box.makeEmpty()
    for(let i=0;i<group.ids.length;i++)box.expandByPoint(point.fromArray(grid.skin,group.ids[i]))
    box.getBoundingSphere(group.sphere)
    group.sphere.radius+=group.extent*scale
  }
  grid.version=pose.version
}

// Physical pages contain up to 128 visible roots. Reuse unchanged pages
// when a crop moves or an expression changes. The last page may shrink
// without rewriting the now unused tail.
function pack(grid,geo,step){
  const {groups,rootCell,master}=grid
  const index=grid.index??=previewIndexBuffer(geo,'_fiberIndex')
  const src=master.array,dst=index.array
  let n=0,dirty=false
  index.clearUpdateRanges()
  for(let i=0;i<rootCell.length;i++){
    if(!groups[rootCell[i]].visible)continue
    const from=i*step,to=n*step
    // The first vertex identifies a whole immutable ribbon.
    if(n>=grid.resident||dst[to]!==src[from]){
      dirty=true
      for(let k=0;k<step;k++)dst[to+k]=src[from+k]
    }
    n++
    if(n%pageRoots===0&&dirty){
      index.addUpdateRange((n-pageRoots)*step,pageRoots*step)
      dirty=false
    }
  }
  if(dirty)index.addUpdateRange((n-n%pageRoots)*step,(n%pageRoots)*step)
  if(index.updateRanges.length)index.needsUpdate=true
  grid.resident=n
}

// Returns zero for an entirely rejected layer, or a record for restoring
// a partial draw. The full original draw is the fallback for an unfamiliar
// layout, restricted draw range, or more than 8 MiB of extra index storage.
export function selectFiberPages(obj,pose,outside){
  const geo=obj.geometry,master=geo.index
  const stride=pose?.uniforms?.groomStride?.value
  if(!stride||!pose.count||!master||geo.drawRange.start||geo.drawRange.count<master.count||
    master.count>maxIndices||geo.groups.length)return
  const count=pose.count/stride,step=6*(stride-1)
  if(!Number.isInteger(count)||count*step!==master.count)return
  let grid=cache.get(geo)
  if(!grid){
    const data=clusters(pose,obj.userData.fiberLayer==='brow',stride,count)
    grid={...data,master,pose,resident:0}
    cache.set(geo,grid)
  }
  if(!grid.groups||grid.master!==master||grid.pose!==pose)return
  if(grid.version!==pose.version)refit(grid,pose)
  let visible=0
  for(const group of grid.groups){
    const show=!outside(obj,group.sphere)
    if(show)visible+=group.count
    if(show!==group.visible){group.visible=show;grid.changed=true}
  }
  if(!visible)return 0
  if(visible===count)return
  if(grid.changed){
    pack(grid,geo,step)
    grid.changed=false
  }
  grid.fullCount=geo.drawRange.count
  geo.setIndex(grid.index)
  geo.drawRange.count=visible*step
  return geo
}

export function restoreFiberPages(geo){
  const grid=cache.get(geo)
  geo.setIndex(grid.master)
  geo.drawRange.count=grid.fullCount
}
