import * as T from 'three'
import {packFlowMap} from './flow-map.js'

// Read base color before lighting, including KHR_texture_transform, tint and COLOR_0.
function sampler(mat,attrs,cache){
  const map=mat.map,uv=attrs[map?.channel?'uv'+map.channel:'uv'],pixel=new T.Vector2()
  if(map&&!uv)throw Error('The mannequin texture has no matching UV coordinates.')
  if(map&&!cache.has(map)){
    const image=map.image
    if(!image?.width||image.width*image.height>16777216)throw Error('Use an embedded base color texture up to 4K.')
    const canvas=document.createElement('canvas')
    canvas.width=image.width;canvas.height=image.height
    const ctx=canvas.getContext('2d')
    ctx.drawImage(image,0,0)
    cache.set(map,ctx.getImageData(0,0,image.width,image.height))
    if(map.matrixAutoUpdate)map.updateMatrix()
  }
  const tex=cache.get(map),out=new T.Color(),tint=new T.Color()
  return (i,j,k,u,v)=>{
    const mix=(a,f)=>a[f](i)*(1-u-v)+a[f](j)*u+a[f](k)*v
    out.copy(mat.color)
    if(attrs.color&&mat.vertexColors){
      const c=attrs.color
      out.multiply(tint.setRGB(mix(c,'getX'),mix(c,'getY'),mix(c,'getZ')))
    }
    if(tex){
      pixel.set(mix(uv,'getX'),mix(uv,'getY'))
      map.transformUv(pixel)
      const x=Math.min(tex.width-1,Math.floor(pixel.x*tex.width)),y=Math.min(tex.height-1,Math.floor(pixel.y*tex.height))
      const a=4*(y*tex.width+x),d=tex.data
      out.multiply(tint.setRGB(d[a]/255,d[a+1]/255,d[a+2]/255,T.SRGBColorSpace))
    }
    return out.convertLinearToSRGB()
  }
}

// Uniform subdivision makes the cutoff finer than the source triangles and
// keeps neighboring edges coincident even across a GLB material/UV seam.
export function sampleBust(root){
  root.updateMatrixWorld(true)
  const uv=new T.Vector2(),maps=new Set(),cache=new Map(),positions=buffer(Float32Array),colors=buffer(Float32Array)
  const weld=welder(),points=buffer(Float32Array),indices=buffer(Uint32Array)
  const a=new T.Vector3(),b=a.clone(),c=a.clone(),p=a.clone()
  let count=0
  root.traverse(o=>{if(o.isMesh)count+=(o.geometry.index||o.geometry.attributes.position).count/3})
  if(!Number.isInteger(count)||!count||count>200000)throw Error('Choose a triangulated mannequin GLB under 200k faces.')
  const n=Math.max(1,Math.min(6,Math.floor(Math.sqrt(180000/count))))
  const uvs=new Float32Array(count*n*n*6)
  root.traverse(o=>{
    if(!o.isMesh)return
    const g=o.geometry,attr=g.attributes.position,idx=t=>g.index?g.index.getX(t):t
    const groups=Array.isArray(o.material)?g.groups:[{start:0,count:(g.index||attr).count}]
    for(const group of groups){
      const material=Array.isArray(o.material)?o.material[group.materialIndex]:o.material
      const sample=sampler(material,g.attributes,cache),map=material.map
      maps.add(map)
      const texcoord=g.attributes[map?.channel?'uv'+map.channel:'uv']
      for(let f=group.start;f<group.start+group.count;f+=3){
        const i=idx(f),j=idx(f+1),k=idx(f+2)
        a.fromBufferAttribute(attr,i).applyMatrix4(o.matrixWorld)
        b.fromBufferAttribute(attr,j).applyMatrix4(o.matrixWorld).sub(a)
        c.fromBufferAttribute(attr,k).applyMatrix4(o.matrixWorld).sub(a)
        function vertex(u,v){
          p.copy(a).addScaledVector(b,u/n).addScaledVector(c,v/n)
          const id=weld(Math.round(p.x*1e6),Math.round(p.y*1e6),Math.round(p.z*1e6),points.length/3)
          if(id===points.length/3)points.push(p.x,p.y,p.z)
          // Positions weld across seams, texture coordinates must stay per corner.
          if(map){
            const at=f=>texcoord[f](i)*(1-(u+v)/n)+texcoord[f](j)*u/n+texcoord[f](k)*v/n
            uv.set(at('getX'),at('getY')).applyMatrix3(map.matrix)
            uvs[indices.length*2]=uv.x
            uvs[indices.length*2+1]=map.flipY?uv.y:1-uv.y
          }
          indices.push(id)
          positions.push(p.x,p.y,p.z)
        }
        function triangle(u,v,d){
          const color=sample(i,j,k,(u+d/3)/n,(v+d/3)/n)
          colors.push(color.r,color.g,color.b)
          vertex(u,v);vertex(u+d,v);vertex(u,v+d)
        }
        for(let u=0;u<n;u++)for(let v=0;v<n-u;v++){
          triangle(u,v,1)
          if(u+v+1<n)triangle(u+1,v+1,-1)
        }
      }
    }
  })
  const image=maps.size===1&&maps.values().next().value?.image
  const flowMap=image&&uvs.length===indices.length*2?packFlowMap(image,uvs):undefined
  return {flowMap,positions:positions.done(),colors:colors.done(),points:points.done(),indices:indices.done()}
}

function buffer(type){
  let data=new type(1024),length=0
  return {
    get length(){return length},
    push(...values){
      if(length+values.length>data.length){
        const next=new type(Math.max(2*data.length,length+values.length))
        next.set(data.subarray(0,length))
        data=next
      }
      for(const v of values)data[length++]=v
    },
    done:()=>data.slice(0,length)
  }
}

const same=(a,b)=>a===b||a!==a&&b!==b
function welder(){
  let size=1<<12,keys=new Float64Array(size*3),values=new Int32Array(size).fill(-1),used=0
  const slot=(x,y,z)=>(Math.imul(x|0,73856093)^Math.imul(y|0,19349663)^Math.imul(z|0,83492791))&(size-1)
  function insert(x,y,z,value){
    let i=slot(x,y,z)
    while(values[i]>=0)i=(i+1)&(size-1)
    keys[3*i]=x;keys[3*i+1]=y;keys[3*i+2]=z;values[i]=value
  }
  return (x,y,z,next)=>{
    for(let i=slot(x,y,z);values[i]>=0;i=(i+1)&(size-1))
      if(same(keys[3*i],x)&&same(keys[3*i+1],y)&&same(keys[3*i+2],z))return values[i]
    if(2*++used>size){
      const old=keys,oldValues=values
      size*=2;keys=new Float64Array(size*3);values=new Int32Array(size).fill(-1)
      for(let i=0;i<oldValues.length;i++)if(oldValues[i]>=0)insert(old[3*i],old[3*i+1],old[3*i+2],oldValues[i])
    }
    insert(x,y,z,next)
    return next
  }
}

export const defaultThreshold=.24
export function isolateHair(samples,key,threshold=defaultThreshold){
  const {colors,points,indices}=samples
  const {mask,likelySkin}=cleanMask(samples,key,threshold),kept=[],vertices=[],used=new Map()
  let removed=0
  for(let f=0;f<colors.length;f+=3){
    if(mask[f/3]){removed++;continue}
    for(let k=f;k<f+3;k++){
      const id=indices[k]
      if(!used.has(id)){
        used.set(id,vertices.length/3)
        vertices.push(points[3*id],points[3*id+1],points[3*id+2])
      }
      kept.push(used.get(id))
    }
  }
  const ratio=removed/mask.length
  const error=!removed||ratio<.01?'No clear mannequin color. Check the texture and key.':
    !kept.length||ratio>.995?'No usable hair remains. Adjust the key.':''
  let flowMap
  if(samples.flowMap){
    const uv=new Uint16Array(kept.length*2),source=samples.flowMap.uv
    const coverage=new Uint8Array(kept.length/3)
    for(let i=0,j=0;i<mask.length;i++)if(!mask[i]){
      // Partial key colour is evidence of a fade, even on a connected
      // region that passed the binary cut. Keep it separate from tone.
      const r=colors[3*i],g=colors[3*i+1],b=colors[3*i+2]
      const spill=key==='magenta'?Math.min(r,b)-g:g-Math.max(r,b)
      coverage[j/6]=Math.round(255*(1-T.MathUtils.clamp(spill/(defaultThreshold*(.16+Math.max(r,g,b))),0,1)))
      uv.set(source.subarray(i*6,i*6+6),j)
      j+=6
    }
    flowMap={...samples.flowMap,uv,coverage}
  }
  const warning=threshold>defaultThreshold&&likelySkin>removed*1.4?
    'Some mannequin color remains. Lower the threshold if the shoulders are visible.':''
  return {mask,ratio,error,warning,flowMap,positions:new Float32Array(vertices),indices:new Uint32Array(kept)}
}

// Estimate the head center separately from the full silhouette. A long lock
// over one shoulder would otherwise translate the whole wig toward its tips.
export function bustFit(samples,hair,radius){
  const p=new T.Vector3(),bounds=new T.Box3().setFromArray(samples.points)
  const shell=new T.Box3().setFromArray(hair.positions)
  const height=bounds.max.y-bounds.min.y,span=bounds.max.x-bounds.min.x
  // A long tail can extend below the bust. Only use the full
  // silhouette as a sanity check when no skin landmarks survived.
  const anchor=landmarks(samples,hair,shell)
  if(!anchor&&(span/height<.52||span/height>.93))return {}
  const cap=new T.Box3()
  for(let i=0;i<hair.positions.length;i+=3){
    p.fromArray(hair.positions,i)
    if(p.y>bounds.max.y-height*.25)cap.expandByPoint(p)
  }
  if(cap.isEmpty())return {}
  const clamp=(x,lo,hi)=>Math.round(T.MathUtils.clamp(x,lo,hi))
  const meters=anchor?.meters??.538/height
  // A compact shell can sit entirely inside the top quarter of the
  // bounds. In that case cap and shell have the same centre, giving
  // zero correction regardless of the actual position of the face.
  if(radius&&hair.flowMap?.coverage&&anchor?.brow!=null){
    const mm=anchor.meters*1000,above=(shell.max.y-anchor.chin)*mm
    const aboveChin=shell.min.y>anchor.chin
    const wide=(shell.max.x-shell.min.x)*mm
    if(aboveChin&&above<300&&wide<220){
      // Register the temples and forehead against the portrait scalp.
      // The bare mannequin has a 150 mm temple span at eye level.
      const ratio=T.MathUtils.clamp((radius(Math.PI/2,0)+radius(-Math.PI/2,0))/150,1,1.1)
      const center=shell.getCenter(p)
      return {scale:clamp(wide*ratio/2.2,40,220),
        x:clamp((center.x-anchor.cx)*mm*ratio,-120,120),
        z:clamp(10+radius(0,0)+(center.z-anchor.brow)*mm*ratio,-150,150),
        y:clamp(1490+above*ratio-1737,-10,95),registered:true}
    }
  }
  const delta=shell.getCenter(new T.Vector3()).sub(cap.getCenter(p)).multiplyScalar(meters*1000)
  return {y:anchor?.y??0,scale:clamp((shell.max.x-shell.min.x)*meters/.22*100,40,220),
    x:clamp(delta.x,-120,120),z:clamp(delta.z,-150,150)}
}

// Weakly keyed patches surrounded by discarded skin can generate false
// strands. Only discard small islands touching that skin and containing
// no clear non-key triangle. Detached locks retain their own identity.
function cleanMask({colors,indices,points},key,threshold){
  const mask=new Uint8Array(colors.length/3)
  const parent=new Int32Array(points.length/3).fill(-1)
  const border=new Uint8Array(parent.length)
  function find(i){
    while(parent[i]>=0){
      const p=parent[i]
      if(parent[p]>=0)parent[i]=parent[p]
      i=parent[i]
    }
    return i
  }
  function join(a,b){
    a=find(a);b=find(b)
    if(a===b)return
    if(parent[b]<parent[a]){const tmp=a;a=b;b=tmp}
    parent[a]+=parent[b];parent[b]=a
  }
  let kept=0,likelySkin=0
  for(let f=0;f<colors.length;f+=3){
    const r=colors[f],g=colors[f+1],b=colors[f+2]
    const score=key==='magenta'?Math.min(r,b)-g:g-Math.max(r,b)
    const level=.16+Math.max(r,g,b)
    const i=indices[f],j=indices[f+1],k=indices[f+2]
    if(score>defaultThreshold*level)likelySkin++
    if(score>threshold*level){
      mask[f/3]=1
      border[i]=border[j]=border[k]=1
    }else{
      if(score>.08*level)mask[f/3]=2
      join(i,j);join(i,k)
      kept++
    }
  }
  const edge=new Uint8Array(parent.length),count=new Uint32Array(parent.length)
  for(let i=0;i<parent.length;i++)if(border[i])edge[find(i)]=1
  for(let i=0;i<mask.length;i++)if(mask[i]!==1){
    const id=find(indices[3*i])
    if(mask[i]===0)edge[id]=0
    count[id]++
  }
  for(let i=0;i<mask.length;i++)if(mask[i]===2){
    const id=find(indices[3*i])
    mask[i]=edge[id]&&count[id]<kept*.005?1:0
  }
  return {mask,likelySkin}
}

// A local GLB has no reliable forward-axis metadata. Require both the
// shoulder span and a unique forward chin step before turning it.
export function mannequinYaw(samples,hair){
  if(hair.error||!hair.mask)return 0
  const shell=new T.Box3().setFromArray(hair.positions)
  if(landmarks(samples,hair,shell))return 0
  const matches=[-Math.PI/2,Math.PI/2,Math.PI].filter(yaw=>landmarks(samples,hair,shell,yaw))
  return matches.length===1?matches[0]:0
}

// Estimate the extra height above a bare crown from keyed skin. The generated
// bust has 386 mm shoulders, about 380 mm after trimming sparse edge points.
// The chin is a forward step in its centre profile. Reject clipped shoulder
// views or a hidden chin rather than treating a hair tip as a landmark.
function landmarks({points,indices},{mask},shell,yaw=0){
  if(!mask||!indices)return
  const cos=Math.round(Math.cos(yaw)),sin=Math.round(Math.sin(yaw))
  const skin=new Float32Array(mask.length*3),xs=new Float32Array(mask.length)
  let n=0,base=Infinity,top=-Infinity
  for(let i=0;i<mask.length;i++)if(mask[i]){
    const a=3*indices[3*i],b=3*indices[3*i+1],c=3*indices[3*i+2]
    const y=(points[a+1]+points[b+1]+points[c+1])/3
    const x=(points[a]+points[b]+points[c])/3,z=(points[a+2]+points[b+2]+points[c+2])/3
    xs[n]=skin[3*n]=cos*x+sin*z
    skin[3*n+1]=y
    skin[3*n+2]=cos*z-sin*x
    n++
    base=Math.min(y,base);top=Math.max(y,top)
  }
  if(n<400)return
  xs.subarray(0,n).sort()
  const trim=Math.floor(n*.005),left=xs[trim],right=xs[n-1-trim]
  const width=right-left,cx=(right+left)*.5
  if(!(width>0)||top-base<width*.8||top-base>width*1.9)return

  const mm=380/width,step=5/mm
  const rows=Array.from({length:90},()=>({min:Infinity,max:-Infinity,z:-Infinity}))
  for(let i=0;i<3*n;i+=3){
    const r=rows[Math.floor((skin[i+1]-base)/step)]
    if(!r)continue
    const x=skin[i]
    r.min=Math.min(r.min,x);r.max=Math.max(r.max,x)
    if(Math.abs(x-cx)<width*.05)r.z=Math.max(r.z,skin[i+2])
  }
  if(rows.slice(0,40).filter(r=>r.max-r.min>width*.8).length<15)return
  const front=i=>[rows[i-1].z,rows[i].z,rows[i+1].z].sort((a,b)=>a-b)[1]
  let rise=35,chin
  // 5 mm bins. Search for a sustained forward step 200–365 mm above the base.
  for(let i=40;i<=73;i++){
    if(rows[i].max-rows[i].min>width*.6)continue
    const neck=front(i-3),jaw=front(i+3)
    const delta=(jaw-neck)*mm
    if(!Number.isFinite(delta)||delta<rise||delta>100)continue
    const mid=(jaw+neck)*.5
    if(front(i-1)<mid&&front(i)>=mid&&front(i+7)>mid){
      rise=delta;chin=i
    }
  }
  if(!chin)return
  // Nominal portrait chin at 1490 mm, existing crown anchor at 1737 mm.
  const y=Math.round(1490+(shell.max.y-(base+chin*step))*mm-1737)
  if(y>=-45&&y<=130){
    const brow=chin+25<rows.length?front(chin+24):NaN
    return {meters:mm*.001,y:Math.max(0,y),cx,chin:base+chin*step,brow:Number.isFinite(brow)?brow:null}
  }
}
