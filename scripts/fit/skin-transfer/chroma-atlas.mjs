// Neutral Face 1001 chart. Input samples use the original triangle index
// and (u,v) of projection.mjs. Values are log chromaticity deltas, never
// absolute RGB, lit colour, lightness, or tangent-space normal components.
import {png} from '../../../src/hair-studio/locks/game-glb.js'
import {faceTile} from '../normal-study/uv.mjs'
import {meshFromFrame} from './mesh.mjs'
import {tissue} from './color-rays.mjs'
import {ramp} from './pigment.mjs'

export function chromaMesh(body,frame){
  return {...meshFromFrame(body,frame),tile:faceTile(body)}
}

export function createLayer(mesh,kind,{size=2048}={}){
  if(!['skin','lips'].includes(kind)||!Number.isInteger(size)||size<32||size>2048||
     !mesh?.tile?.uv||mesh.index?.length!==mesh.tile.index.length||!mesh.lip||!mesh.anchor)
    throw Error('A chroma layer requires a fitted face tile and skin or lips.')
  return {mesh,kind,size,samples:[],report:{submitted:0,protected:0,outOfRange:0,accepted:0}}
}

function read(mesh,f,u,v,out){
  const {index,anchor,lip,regions}=mesh
  const a=3*index[3*f],b=3*index[3*f+1],c=3*index[3*f+2],w=1-u-v
  const attr=(field,i)=>w*field[a+i]+u*field[b+i]+v*field[c+i]
  out.region=regions[f]
  out.x=attr(anchor,0)*1000
  out.y=attr(anchor,1)*1000-1600
  out.z=attr(anchor,2)*1000
  out.rim=attr(lip,0)
  out.band=attr(lip,1)
  out.exterior=attr(lip,2)
  return out
}

function category(p,kind){
  if(!p.region||/^(Eyes|Lip seam|Nose base|Neck|Under chin|Throat|Crown|Back|.* ear)$/.test(p.region))return 0
  if(kind==='skin')return tissue(p)?1:0
  if(p.rim<=.25||Math.abs(p.band)<=.09||Math.abs(p.band)>=.98||p.exterior<=.58||
    Math.abs(p.x)>24||p.z<94)return 0
  return p.band>0?2:3
}

export function addSample(layer,{triangle:f,u,v},logRG,logBG,confidence){
  const {mesh,report}=layer
  report.submitted++
  if(!Number.isInteger(f)||f<0||f>=mesh.index.length/3||![u,v,logRG,logBG,confidence].every(Number.isFinite)||
    u< -1e-6||v< -1e-6||u+v>1.000001||confidence<0||confidence>1)
    throw Error('Invalid chroma sample or barycentric location.')
  if(!confidence||!mesh.tile.face[f]){report.protected++;return false}
  const p=read(mesh,f,u,v,{}),zone=category(p,layer.kind)
  if(!zone){report.protected++;return false}
  if(Math.max(Math.abs(logRG),Math.abs(logBG))>.35)report.outOfRange++
  const cap=x=>Math.min(.35,Math.max(-.35,x))
  layer.samples.push({...p,f,zone,r:cap(logRG),b:cap(logBG),q:confidence})
  report.accepted++
  return true
}

// Re-evaluate tissue at each UV pixel centre. Only samples on the same
// triangle or its immediate welded fan can influence that texel. A lobe
// cannot jump across the closed mouth or between folded sheets of skin.
function raster(mesh,size,visit){
  const {face,index,uv}=mesh.tile
  for(let f=0;f<face.length;f++){
    if(!face[f])continue
    const a=2*index[3*f],b=2*index[3*f+1],c=2*index[3*f+2]
    const x0=uv[a]*size-.5,y0=(1-uv[a+1])*size-.5
    const x1=uv[b]*size-.5,y1=(1-uv[b+1])*size-.5
    const x2=uv[c]*size-.5,y2=(1-uv[c+1])*size-.5
    const dx=x1-x0,dy=y1-y0,sx=x2-x0,sy=y2-y0,det=dx*sy-dy*sx
    if(Math.abs(det)<1e-8)continue
    const X=Math.min(size-1,Math.floor(Math.max(x0,x1,x2)))
    const Y=Math.min(size-1,Math.floor(Math.max(y0,y1,y2)))
    const start=Math.max(0,Math.ceil(Math.min(x0,x1,x2)))
    for(let y=Math.max(0,Math.ceil(Math.min(y0,y1,y2)));y<=Y;y++)for(let x=start;x<=X;x++){
      const u=((x-x0)*sy-(y-y0)*sx)/det,v=(dx*(y-y0)-dy*(x-x0))/det
      if(u>=-1e-7&&v>=-1e-7&&u+v<=1.0000001)visit(y*size+x,f,u,v)
    }
  }
}

export function mergeLayers(...input){
  const layers=input.filter(Boolean)
  const {mesh,size}=layers[0]??{}
  if(!mesh||layers.some(p=>p.size!==size||p.mesh!==mesh)||new Set(layers.map(p=>p.kind)).size!==layers.length)
    throw Error('Merge separate skin and lip layers on the same mesh and resolution.')
  const {index}=mesh,near=new Map(),owners=new Int32Array(size*size),regions=new Uint8Array(size*size)
  const report={layers:{},active:0,skin:0,upper:0,lower:0,conflict:0,overlap:0}
  for(const layer of layers){
    report.layers[layer.kind]={...layer.report}
    for(const s of layer.samples)for(let k=0;k<3;k++){
      const id=index[3*s.f+k]
      if(!near.has(id))near.set(id,[])
      near.get(id).push(s)
    }
  }
  const rgba=new Uint8Array(4*size*size)
  for(let j=0;j<rgba.length;j+=4){rgba[j]=rgba[j+1]=128;rgba[j+3]=255}
  const point={},tags=['','skin','upper','lower']
  let last=-1,rows,skin,lips
  raster(mesh,size,(i,f,u,v)=>{
    if(owners[i]){
      // Reject all multiply-owned texels. An exact shared UV edge can be
      // sampled by both adjacent triangles, which agree in neutral space.
      const prev=owners[i]-1
      if(prev<0)return
      let shared=0
      for(let j=0;j<3;j++)for(let k=0;k<3;k++)if(index[3*prev+j]===index[3*f+k])shared++
      if(shared===2&&Math.min(u,v,1-u-v)<1e-6)return
      owners[i]=-1
      const j=4*i
      if(rgba[j+2]){
        report.active--
        report[tags[regions[i]]]--
      }
      rgba[j]=rgba[j+1]=128;rgba[j+2]=0
      report.overlap++
      return
    }
    owners[i]=f+1
    if(last!==f){
      last=f
      const set=new Set()
      for(let k=0;k<3;k++){
        const a=near.get(index[3*f+k])
        if(a)for(const q of a)set.add(q)
      }
      rows=[...set]
      skin=rows.some(s=>s.zone===1)
      lips=rows.some(s=>s.zone!==1)
    }
    if(!rows.length) return
    const p=read(mesh,f,u,v,point)
    const zone=(lips&&category(p,'lips'))||(skin&&category(p,'skin'))
    if(!zone)return
    const lip=zone!==1,range=lip?.62:1.45,falloff=lip?.28:.64
    let r=0,b=0,support=0,weight=0,rr=0,bb=0,dist=range
    for(const s of rows){
      if(s.zone!==zone)continue
      const d2=(p.x-s.x)**2+(p.y-s.y)**2+(p.z-s.z)**2
      if(d2>=range*range||lip&&Math.abs(p.band-s.band)>.22)continue
      const d=Math.sqrt(d2),kernel=Math.exp(-d2/(2*falloff*falloff))*ramp(range,.55*range,d)
      const w=kernel*s.q
      r+=w*s.r;b+=w*s.b;rr+=w*s.r*s.r;bb+=w*s.b*s.b
      weight+=w;support+=kernel;dist=Math.min(dist,d)
    }
    if(weight<1e-4) return
    r/=weight;b/=weight
    const spread=Math.sqrt(Math.max(0,(rr+bb)/weight-r*r-b*b))
    if(spread>=.075){report.conflict++;return}
    let q=weight/support*ramp(lip?range:.85,.22,dist)*ramp(.075,.025,spread)
    if(lip)q*=ramp(.25,.8,p.rim)*ramp(.09,.2,Math.abs(p.band))*ramp(.98,.75,Math.abs(p.band))*ramp(.58,.85,p.exterior)
    else q*=ramp(0,.35,tissue(p).skin)
    const confidence=Math.round(255*q)
    if(!confidence||Math.max(Math.abs(r),Math.abs(b))*q<.5*.35/127)return
    const j=4*i
    rgba[j]=128+Math.round(127*r/.35)
    rgba[j+1]=128+Math.round(127*b/.35)
    rgba[j+2]=confidence
    regions[i]=zone
    report.active++;report[tags[zone]]++
  })
  return {png:png(size,rgba),rgba,report,size,chart:mesh.tile.chart}
}
