import {Vector3} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {fibreSample} from './calf-fibres.js'

// Contact is solved in the moving tibial frame. x is lateral, y is
// distance from the ankle, z is posterior. Keep atlas connectivity for the
// material samples; calf-surface reconstructs the closed contact boundary.
// Grid coordinates: x in 1/136 shin lengths, y in percent; depths,
// contact margins and displacements in metres. Gains are animation fits.
const width=65,mid=32,height=101,count=width*height
const mix=(a,b,t)=>a+t*(b-a)
const grid=()=>new Float32Array(count)
const border=.000735

function value(field,i,a,b){
  return mix(mix(field[i],field[i+1],a),mix(field[i+width],field[i+width+1],a),b)
}

// Absolute signed volume relative to one vertex to limit cancellation.
// Only for closed, oriented surfaces; this is not a self-intersection test.
export function enclosedVolume(p,faces){
  let sum=0
  const x=p[0],y=p[1],z=p[2]
  for(let i=0;i<faces.length;i+=3){
    const a=3*faces[i],b=3*faces[i+1],c=3*faces[i+2]
    const bx=p[b]-x,by=p[b+1]-y,bz=p[b+2]-z
    const cx=p[c]-x,cy=p[c+1]-y,cz=p[c+2]-z
    sum+=(p[a]-x)*(by*cz-bz*cy)+(p[a+1]-y)*(bz*cx-bx*cz)+(p[a+2]-z)*(bx*cy-by*cx)
  }
  return Math.abs(sum)/6
}

// Project triangle depths on an ordered grid. Uniform stations serve
// the muscle solver; a per-row origin and spacing follow narrow layers.
export function raster(p,faces,roof,floor,stride=width,lines=height,chart){
  for(let i=0;i<faces.length;i+=3){
    const a=3*faces[i],b=3*faces[i+1],c=3*faces[i+2]
    // Thin triangles often fall between two stations. Reject those
    // before forming the lateral bounds and barycentric coordinates.
    const y=p[a+1],first=Math.max(0,Math.ceil(Math.min(y,p[b+1],p[c+1])))
    const last=Math.min(lines-1,Math.max(y,p[b+1],p[c+1]))
    if(first>last)continue
    const x=p[a],z=p[a+2]
    const u=p[b]-x,v=p[b+1]-y,r=p[c]-x,s=p[c+1]-y
    const den=u*s-v*r
    if(Math.abs(den)<1e-9)continue
    const xmax=Math.max(x,p[b],p[c]),xmin=Math.min(x,p[b],p[c])
    for(let h=first;h<=last;h++){
      const start=chart?chart.left[h]:0,dx=chart?chart.dx[h]:1
      const end=Math.min(stride-1,(xmax-start)/dx)
      for(let l=Math.max(0,Math.ceil((xmin-start)/dx));l<=end;l++){
        const d=start+dx*l-x
        const j=(s*d-r*(h-y))/den,k=(u*(h-y)-v*d)/den
        if(j<0||k<0||j+k>1)continue
        const o=l+stride*h
        const depth=z+(p[b+2]-z)*j+(p[c+2]-z)*k
        if(roof)roof[o]=Math.max(roof[o],depth)
        if(floor)floor[o]=Math.min(floor[o],depth)
      }
    }
  }
}

// Ring relaxation reduces sharp folds on compressed cells. Precompute the
// one-ring for each closed surface, then reuse both buffers across frames.
function relaxer(faces,n,ref,id,cell){
  const adj=Array.from({length:n},()=>[])
  for(let i=0;i<faces.length;i++){
    const a=faces[i],b=faces[i%3===2?i-2:i+1]
    adj[a].push(3*b)
  }
  const offsets=new Uint32Array(n+1),indices=new Uint32Array(faces.length)
  for(let j=0;j<n;j++){
    indices.set(adj[j],offsets[j])
    offsets[j+1]=offsets[j]+adj[j].length
  }
  const work=new Float32Array(3*n),rate=new Float32Array(n),inv=new Float64Array(n)
  for(let i=0;i<n;i++){
    const u=ref[i*3+1],h=ref[i*3]
    let maxEdge=0
    for(const j of adj[i]){
      const dx=ref[j]-h,dy=(ref[j+1]-u)*1.36,dz=(ref[j+2]-ref[3*i+2])/cell
      maxEdge=Math.max(maxEdge,dx*dx+dy*dy+dz*dz)
    }
    // Don't wash out the fibular ridge or average over a long edge.
    const ridge=id===0?0:smooth(35,47,u)*smooth(96,86,u)*smooth(29,36,h)
    const count=adj[i].length
    inv[i]=count?1/count:0
    if(count)rate[i]=.62*smooth(81,36,maxEdge)*(1-ridge)
  }
  // The clipped and expanded surfaces use exactly the same stencil.
  // Visit the neighbours once, keeping both Float32 rounding points.
  const other=new Float32Array(3*n)
  return (p,peak)=>{
    // Paired passes leave the answer in p.
    for(let pass=0;pass<8;pass++){
      const q=pass%2?work:p,d=pass%2?p:work
      const r=pass%2?other:peak,e=pass%2?peak:other
      for(let i=0,j=0;i<p.length;i+=3,j++){
        let x=0,y=0,z=0,s=0,t=0,u=0
        for(let k=offsets[j];k<offsets[j+1];k++){
          // Pinned vertex: its own ring sum has zero weight.
          if(rate[j]===0)break
          const a=indices[k]
          x+=q[a];y+=q[a+1];z+=q[a+2]
          s+=r[a];t+=r[a+1];u+=r[a+2]
        }
        const w=inv[j],alpha=rate[j]
        d[i]=mix(q[i],x*w,alpha)
        d[i+1]=mix(q[i+1],y*w,alpha)
        d[i+2]=mix(q[i+2],z*w,alpha)
        e[i]=mix(r[i],s*w,alpha)
        e[i+1]=mix(r[i+1],t*w,alpha)
        e[i+2]=mix(r[i+2],u*w,alpha)
      }
    }
  }
}

// The belly solve deliberately stops at the posterior compartment.
// Distal tendon contacts and the anterior muscles keep their own drivers.
const key=['medial','lateral','soleus']
export function calfLayers(bindings,space,rows,skinRadius){
  const byId=id=>bindings.find(b=>b.part.id===id)
  const muscles=key.map(byId)
  if(!muscles.every(Boolean)||!['tibia','fibula','femur'].every(byId))return
  if(muscles.some(link=>!(enclosedVolume(link.bind,link.part.indices)>1e-10)))return
  const span=space.length,cell=span/136
  const point=new Vector3()
  function material(link){
    const p=new Float32Array(link.bind.length)
    for(let i=0;i<p.length;i+=3){
      point.fromArray(link.bind,i).sub(space.ankle)
      p[i]=mid+point.dot(space.out)/cell
      p[i+1]=100*point.dot(space.up)/span
      p[i+2]=-point.dot(space.front)
    }
    return p
  }
  const bone=grid().fill(-.1),core=grid().fill(-.1)
  for(const id of ['tibia','fibula']){
    const link=byId(id)
    raster(material(link),link.part.indices,bone)
  }
  // Carry a little room around the edge of the cortical surface.
  for(let i=width+1;i<count-width-1;i++){
    if(i%width===0||i%width===width-1)continue
    const v=Math.max(bone[i],bone[i+1],bone[i-1],bone[i-width],bone[i+width])
    core[i]=v+.0021
  }

  function bridge(data,step,vertical){
    for(let i=width;i<count-width;i++)
      data[i]=Math.max(data[i],i%width?data[i-1]-step:data[i],data[i-width]-vertical)
    for(let i=count-width-1;i>=width;i--)
      data[i]=Math.max(data[i],i%width===width-1?data[i]:data[i+1]-step,data[i+width]-vertical)
  }
  const scratch=grid()
  function blur(data){
    for(let i=width;i<count-width;i++){
      const x=i%width
      scratch[i]=x===0||x===width-1?data[i]:.25*(data[i-1]+2*data[i]+data[i+1])
    }
    for(let i=2*width;i<count-2*width;i++)data[i]=.25*(scratch[i-width]+2*scratch[i]+scratch[i+width])
  }
  bridge(core,.0048,.0055)
  blur(core)
  for(let i=0;i<count;i++)core[i]=Math.max(core[i],bone[i]+.001)
  // Per vertex: grid index, bilinear weights, attachment blend and two limits.
  const layers=muscles.map((link,id)=>{
    const ref=material(link),n=ref.length/3
    const {part}=link
    part.contact=new Float32Array(n)
    return {ref,id,part,relax:relaxer(part.indices,n,ref,id,cell),work:new Float32Array(ref.length),cache:new Float32Array(n*6),
      target:enclosedVolume(link.bind,part.indices),peak:new Float32Array(ref.length),
      neutral:new Float32Array(n)}
  })
  const outer=grid(),inner=grid(),partition=grid(),deep=grid(),shallow=grid(),top=grid(),base=grid()
  const left=new Float32Array(height),right=left.slice(),split=left.slice()
  const a=new Float32Array(49),b=a.slice()
  function envelope(bend,flex=0){
    for(let j=0;j<height;j++){
      const row=rows[Math.min(98,j)],{section:[cx,cz,rx,rz],cover}=row
      const start=j*width
      // A ray beyond the back of a fully flexed knee can hit the thigh.
      // Bridge that fold from the last intact calf section.
      const fold=smooth(77,83,j)*bend
      for(let k=0;k<=48;k++){
        const angle=k*Math.PI/24,r=cover[k%48]
        const radius=clamp(Number.isFinite(r)?r:rx,.004,1.72*Math.max(rx,rz))
        a[k]=cx+Math.cos(angle)*radius
        b[k]=-cz-Math.sin(angle)*radius
      }
      left[j]=a[24]+.0027
      // Reserve space for the turned lateral head before thigh
      // contact starts, not only once the joint is fully closed.
      const turn=flex*(1-bend)*smooth(79,87,j)
      right[j]=a[0]-.0027-(.0135*bend+.011*turn)*smooth(72,79,j)*smooth(96,89,j)
      for(let i=start;i<start+width;i++){
        inner[i]=-cz;outer[i]=-cz
      }
      for(let k=0;k<48;k++){
        const x0=a[k],d=a[k+1]-x0
        if(Math.abs(d)<1e-7)continue
        for(let l=Math.ceil(Math.min(a[k],a[k+1])/cell)+mid;l<=Math.max(a[k],a[k+1])/cell+mid;l++){
          if(l<0||l>=width)continue
          const z=mix(b[k],b[k+1],((l-mid)*cell-x0)/d)
          const i=start+l
          if(k>=24)outer[i]=Math.max(z,outer[i])
          else inner[i]=Math.min(z,inner[i])
        }
      }
      for(let l=0;l<width;l++){
        const i=start+l
        const x=Math.abs(((l-mid)*cell-cx)/rx)
        const free=Math.max(inner[i]+.0035-.00055*bend,-cz-rz*(.25+.76*Math.min(1,x)+.36*bend))
        inner[i]=Math.max(core[i],free)
        const safe=-cz+rz*(1.05-.11*smooth(84,95,j)-.24*flex*(1-bend)*smooth(78,88,j))
        const back=Math.min(outer[i],safe)-.004*turn
        const limit=mix(back,Math.min(back,(.0435+.0525*smooth(86,93,j))*span),fold)
        outer[i]=Math.max(inner[i]+.002,limit-.00245+.00146*bend*smooth(86,72,j))
      }
    }
  }
  envelope(0)
  const restLeft=left.slice(),restRight=right.slice()
  const posterior=Float32Array.from(rows,r=>r.cover[36])
  function compression(){
    let sum=0,n=0
    for(let i=40;i<=78;i+=2){
      const depth=rows[i].cover[36]
      if(!Number.isFinite(depth+posterior[i])||posterior[i]<=0)continue
      sum+=Math.max(0,1-depth/posterior[i])
      n++
    }
    return n?smooth(.035,.405,sum/n):0
  }
  // The two heads meet across a longitudinal septum. Locate it from
  // their medial/lateral faces rather than assuming a midline.
  function septum(layer,sign){
    const {ref}=layer,v=new Float32Array(height).fill(-Infinity)
    for(let i=0;i<ref.length;i+=3){
      const j=Math.round(ref[i+1])
      for(let k=Math.max(j-2,0);k<=Math.min(100,j+2);k++)
        v[k]=Math.max(v[k],sign*(ref[i]-mid)*cell)
    }
    return v
  }
  const medial=septum(layers[0],1),lateral=septum(layers[1],-1)
  for(let j=0;j<height;j++){
    const x=.5*(medial[j]-lateral[j])
    split[j]=Number.isFinite(x)?x:rows[Math.min(j,98)].section[0]
  }
  for(let k=0;k<4;k++)for(let j=1;j<100;j++)split[j]=.5*split[j]+.25*(split[j-1]+split[j+1])

  // Axial transport is independent on the two sides of the interface.
  // The slip and widening gains are dimensionless animation fits, not
  // tissue constants. Local cover contributes even at a fixed knee angle.
  function transport(layer,drive,glide,bend,fibre){
    const {ref,work:p,id,cache,part}=layer
    const head=id<2
    const effort=part.activation
    const slide=-bend*(id===1?.105:head?.048:.064)
    for(let i=0,k=0;i<p.length;i+=3,k+=6){
      const t=ref[i+1],w=smooth(10,37,t)*smooth(101,82,t)
      const shift=fibre?fibreSample(fibre,t*.01,'shift'):(head?1:-.32)*(glide+.004*drive.slide)/span
      const rise=fibre?fibreSample(fibre,t*.01,'lift'):0
      const h=clamp(t+w*100*(slide+shift+.17*bend*(t*.01-.65)),0,99.999)
      const j=Math.floor(h),f=h-j
      const x=(ref[i]-mid)*cell,z=ref[i+2]
      const u=clamp(Math.round(t),0,100)
      const lo=mix(left[j],left[j+1],f),hi=mix(right[j],right[j+1],f)
      const seam=mix(split[j],split[j+1],f)-.022*span*w*bend*bend
      const center=head?split[u]:(restLeft[u]+restRight[u])*.5
      const sign=x<center?-1:1
      const scale=sign<0?center-restLeft[u]:restRight[u]-center
      const origin=head?seam:(lo+hi)*.5
      const bound=sign<0?origin-lo:hi-origin
      const ratio=clamp(bound/Math.max(scale,.01),.65,1.75)
      let l=origin+(x-center)*mix(1,ratio,w)*(1+w*(.05*effort+(head?.47:.3)*bend+.06))
      if(head){
        const side=id===0?-1:1
        const d=side*(l-seam)
        if(d<.003)l=seam+side*(.00045+.00255*Math.exp((d-.003)/.00255))
      }
      l=squeeze(l,lo,hi-(id===2?.012*bend*smooth(65,79,j):0))
      const col=clamp(l/cell+mid,0,width-1.001),r=Math.floor(col)
      const at=r+j*width
      const low=value(inner,at,col-r,f),high=value(outer,at,col-r,f)
      p[i]=col;p[i+1]=h;p[i+2]=z+w*(rise+.001*effort)
      cache[k]=at;cache[k+1]=col-r;cache[k+2]=f;cache[k+3]=smooth(12,25,t)*smooth(106,100,t)
      cache[k+4]=low;cache[k+5]=high
    }
  }
  // Form a sliding interface. The two sides only share a normal
  // constraint; along the leg neither surface is welded to the other.
  function contact(){
    deep.fill(-.12);shallow.fill(.12);top.fill(-.12);base.fill(.12)
    for(const {id,work,part} of layers)raster(work,part.indices,id<2?top:deep,id<2?shallow:base)
    const bias=clamp(.5+.12*(layers[2].part.activation-layers[0].part.activation),.3,.7)
    for(let i=0;i<count;i++){
      const a=inner[i],b=outer[i],space=b-a
      const h=shallow[i],s=deep[i]
      // A missing layer in the column must not displace its neighbor.
      let boundary=mix(h,s,bias)
      if(s<-.11)boundary=h>.11?a+.55*space:h-.001
      else if(h>.11)boundary=s+.001
      const wh=Math.max(0,top[i]-h),ws=Math.max(0,s-base[i])
      // Share compression in proportion to the two sampled thicknesses,
      // reserving more space for the head beside the fibula.
      const share=a+space*(ws+.0015)/(ws+wh*(i%width>mid?2.04:1.18)+.003)
      const intrusion=smooth(0,.014,Math.max(top[i]-b,a-base[i],wh+ws-space))
      partition[i]=clamp(mix(boundary,share,intrusion),a+.14*space,b-.14*space)
    }
    for(let pass=0;pass<3;pass++)blur(partition)
    for(let i=0;i<count;i++){
      const a=inner[i],b=outer[i]
      partition[i]=clamp(partition[i],mix(a,b,.21),mix(a,b,.79))
    }
  }

  // A limited projection near a contact plane maintains a nonzero
  // material derivative instead of folding a complete muscle onto it.
  function squeeze(v,lo,hi){
    if(hi<=lo)return (hi+lo)*.5
    const d=Math.min(.007,(hi-lo)*.42)
    if(v<lo+d)return lo+d*Math.exp((v-lo-d)/d)
    if(v>hi-d)return hi-d*Math.exp((hi-d-v)/d)
    return v
  }
  // A tendon can wrap around the side of a condyle when the leg folds.
  // A posterior height field alone loses that side of the moving knee.
  const femur=byId('femur').part,tibia=byId('tibia').part
  const projected=new Float32Array(Math.max(femur.positions.length,tibia.positions.length))
  const outerKnee=grid(),innerKnee=grid()
  function knee(frame){
    outerKnee.fill(-.1);innerKnee.fill(.1)
    for(const part of [femur,tibia]){
      const p=part.positions
      for(let i=0;i<p.length;i+=3){
        point.fromArray(p,i).sub(frame.ankle)
        projected[i]=16-point.dot(frame.front)*200/span
        projected[i+1]=50+(point.dot(frame.up)-span)*200/span
        projected[i+2]=point.dot(frame.out)
      }
      raster(projected,part.indices,outerKnee,innerKnee)
    }
    for(let i=0;i<count;i++)innerKnee[i]=-innerKnee[i]
    for(const side of [outerKnee,innerKnee]){
      bridge(side,.0018,.0018)
      blur(side)
    }
  }
  function wrap(layer,frame,p){
    if(layer.id===2)return
    const dir=layer.id===0?-1:1
    const side=dir===1?outerKnee:innerKnee
    for(let i=0;i<p.length;i+=3){
      if(layer.ref[i+1]<80)continue
      point.fromArray(p,i).sub(frame.ankle)
      const u=16-point.dot(frame.front)*200/span,v=50+(point.dot(frame.up)-span)*200/span
      if(u<0||u>=width-1||v<0||v>=height-1)continue
      const x=Math.floor(u),y=Math.floor(v)
      const edge=value(side,x+width*y,u-x,v-y)
      const d=dir*point.dot(frame.out)-edge
      const room=.003*smooth(86,97,layer.ref[i+1])*smooth(-.015,.046,dir*(layer.ref[i]-mid)*cell)
      if(d<.006+room){
        const offset=.002+room+.004*Math.exp((d-.006-room)/.004)-d
        point.fromArray(p,i).addScaledVector(frame.out,dir*offset).toArray(p,i)
      }
    }
  }
  function apply(layer,frame){
    const {part,work,ref,cache,id}=layer,{positions:p,contact:correction}=part
    const head=id<2
    const {peak,target}=layer
    const {ankle,out,up,front,length}=frame
    const turn=smooth(.12,2.65,(frame.flexion??0)-(space.flexion??0))
    for(let i=0,k=0;i<work.length;i+=3,k+=6){
      const at=cache[k],a=cache[k+1],b=cache[k+2]
      const sheet=value(partition,at,a,b)
      const lo=cache[k+4],hi=cache[k+5]
      const pad=Math.min(border,(hi-lo)*.13)
      const raw=work[i+2]
      const min=head?sheet+pad:lo,max=head?hi:sheet-pad
      const d=squeeze(raw,min,max)
      let bot=raw,cap=raw,total=0
      for(let v=0;v<=1;v++)for(let u=0;u<=1;u++){
        const idx=at+u+v*width
        const q=(u?a:1-a)*(v?b:1-b)
        const near=head?shallow[idx]:base[idx],far=head?top[idx]:deep[idx]
        if(far<near)continue
        bot+=(near-raw)*q;cap+=(far-raw)*q;total+=q
      }
      const relative=clamp((raw-bot+.0002)/(cap-bot+.0004),0,1)
      const full=mix(min,max,mix(.5,smooth(.055,.945,relative),Math.min(total*4,1)))
      const offset=(full-d)*smooth(99,91,ref[i+1])
      const x=(work[i]-mid)*cell,y=(ref[i+1]>100?ref[i+1]:work[i+1])*length/100
      const t=ref[i+1]*.01
      // Keep the upper ends in material order. Directly blending with
      // the turned femur reverses adjacent rows in a deep knee bend.
      const wrapWeight=head?smooth(.87,.993,t):0
      const w=mix(cache[k+3],1,wrapWeight)
      cache[k+3]=w
      const r=(ref[i]-mid)*cell,h=ref[i+2]
      const u=length*(.916+.36*(t-.90))-.45*(h-.023)
      const v=length*(.026+.078*smooth(.94,1.13,t))+.48*h
      const xt=mix(x,r,wrapWeight)
      const yt=mix(y,mix(t*length,u,turn),wrapWeight)
      // Let the short proximal tendons pass behind the condyles
      // before the remaining clearance is taken up laterally.
      const arch=.022*span*smooth(.885,1.04,t)*smooth(1.13,1.04,t)*smooth(.153,.074,h/span)
      const zt=mix(d,mix(h+arch,v,turn),wrapWeight)
      point.copy(ankle).addScaledVector(out,xt).addScaledVector(up,yt).addScaledVector(front,-zt)
      p[i]=mix(p[i],point.x,w);p[i+1]=mix(p[i+1],point.y,w);p[i+2]=mix(p[i+2],point.z,w)
      peak[i]=p[i]-front.x*w*offset
      peak[i+1]=p[i+1]-front.y*w*offset
      peak[i+2]=p[i+2]-front.z*w*offset
    }
    const volume=x=>enclosedVolume(x,part.indices)
    const fitting=layer.rest==null
    let seat=0
    if(fitting){
      const clipped=volume(p),free=volume(peak)
      if(free>clipped+1e-10)seat=clamp((target-clipped)/(free-clipped),0,1)
    }
    wrap(layer,frame,p)
    wrap(layer,frame,peak)
    layer.relax(p,peak)
    wrap(layer,frame,p)
    wrap(layer,frame,peak)
    const low=volume(p),high=volume(peak)
    if(fitting)layer.goal=mix(low,high,seat)
    // At fixed tangential coordinates, volume is affine in depth.
    // Wrapping around the knee makes this an approximation, so
    // remeasure after the final pass. Send displaced tissue
    // to columns with room. At saturation report the residual, never
    // scale through skin or bone to force a perfect reading.
    const gain=high>low+1e-10?clamp((layer.goal-low)/(high-low),0,1):0
    for(let i=0;i<p.length;i++)p[i]=mix(p[i],peak[i],gain)
    wrap(layer,frame,p)
    const measured=volume(p)
    // Compare against the neutral *seated* mesh, not the overlapping
    // source. Report actual output even if no more free space remains.
    if(fitting)layer.rest=measured
    part.volumeRatio=layer.rest>1e-10?measured/layer.rest:undefined
    let travel=0,samples=0,cover=Infinity
    for(let i=0,j=0;i<p.length;i+=3,j++){
      point.fromArray(p,i).sub(ankle)
      const y=point.dot(up),z=point.dot(front)
      const shift=(z+work[i+2])*cache[j*6+3]
      if(fitting)layer.neutral[j]=shift
      correction[j]=Math.abs(shift-layer.neutral[j])
      if(ref[i+1]>38&&ref[i+1]<80){travel+=y;samples++}
      const t=y/length
      if(t<.16||t>.88)continue
      const [cx,cz]=rows[Math.round(t*100)].section
      const x=point.dot(out)-cx,d=z-cz
      const r=skinRadius(rows,t,x,d)
      if(r>0)cover=Math.min(cover,r-Math.sqrt(x*x+d*d))
    }
    part.thickness=Number.isFinite(cover)?1000*Math.max(0,cover):undefined
    const mean=travel/Math.max(1,samples)
    if(fitting)layer.origin=mean
    part.slide=1000*(mean-layer.origin)
  }
  return (frame,drive,glide,bend,fibres)=>{
    envelope(bend,drive.flex)
    const load=Math.max(.6*bend,compression())
    for(const layer of layers)transport(layer,drive,glide,load,fibres?.[layer.id])
    contact()
    knee(frame)
    for(const layer of layers)apply(layer,frame)
  }
}
