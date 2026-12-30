import {Vector3} from 'three'

// Re-express tangent normals in the destination frame, including mirrored
// islands. Use the same orthogonalization as mapNormal in the renderer.
function frame(chart,i,ab,ac,n){
  const {uv,indices}=chart
  const a=2*indices[i],b=2*indices[i+1],c=2*indices[i+2]
  const du=uv[b]-uv[a],dv=uv[b+1]-uv[a+1]
  const eu=uv[c]-uv[a],ev=uv[c+1]-uv[a+1]
  const sign=Math.sign(du*ev-eu*dv)
  const t=ab.clone().multiplyScalar(ev).addScaledVector(ac,-dv).multiplyScalar(sign).normalize()
  return [t,new Vector3().crossVectors(n,t).multiplyScalar(sign)]
}
function normalBasis(source,target,{triangles,positions}){
  if(triangles.length!==target.indices.length||triangles.some(i=>i<0||i*3+2>=positions.length))
    throw Error('Invalid transfer geometry')
  const basis=new Float32Array(4*triangles.length/3)
  for(let i=0,k=0;i<triangles.length;i+=3,k+=4){
    const vertex=j=>new Vector3().fromArray(positions,3*triangles[i+j])
    const a=vertex(0),ab=vertex(1).sub(a),ac=vertex(2).sub(a)
    const n=new Vector3().crossVectors(ab,ac).normalize()
    const [t,b]=frame(source,i,ab,ac,n),[u,v]=frame(target,i,ab,ac,n)
    if(!b.lengthSq()||!v.lengthSq())basis[k]=basis[k+3]=1
    else basis.set([t.dot(u),b.dot(u),t.dot(v),b.dot(v)],k)
  }
  return basis
}

// Texture fields in top-down image memory. The charts may split vertices
// differently but must describe the same oriented triangle corners.
export function transferPlan(source,target,size,padding=2,remap=null,geometry=null){
  const {indices,uv}=target
  if(!Number.isInteger(size)||size<1||size>8192||!Number.isInteger(padding)||padding<0||padding>16||
    !indices.length||indices.length%3||indices.length!==source.indices.length)throw Error('Invalid transfer dimensions')
  for(const chart of [source,target]){
    const valid=x=>Number.isFinite(x)&&x>=0&&x<=1
    if(chart.uv.length%2||chart.indices.some(i=>!Number.isInteger(i)||i<0||
      !valid(chart.uv[2*i])||!valid(chart.uv[2*i+1])))throw Error('Invalid transfer chart')
  }
  const n=size*size,u=new Float32Array(n),v=new Float32Array(n),covered=new Uint8Array(n)
  const basis=geometry&&normalBasis(source,target,geometry)
  const offset=basis&&new Uint32Array(n)
  for(let i=0;i<indices.length;i+=3){
    const a=2*indices[i],b=2*indices[i+1],c=2*indices[i+2]
    const x0=uv[a]*size-.5,x1=uv[b]*size-.5,x2=uv[c]*size-.5
    const y0=(1-uv[a+1])*size-.5,y1=(1-uv[b+1])*size-.5,y2=(1-uv[c+1])*size-.5
    const det=(x1-x0)*(y2-y0)-(x2-x0)*(y1-y0)
    if(!det)throw Error('Collapsed destination triangle')
    const s=source.uv,aa=2*source.indices[i],bb=2*source.indices[i+1],cc=2*source.indices[i+2]
    const endX=Math.floor(Math.max(x0,x1,x2)),endY=Math.floor(Math.max(y0,y1,y2))
    for(let y=Math.ceil(Math.min(y0,y1,y2));y<=endY;y++){
      for(let x=Math.ceil(Math.min(x0,x1,x2));x<=endX;x++){
        const w1=((x-x0)*(y2-y0)-(x2-x0)*(y-y0))/det
        const w2=((x1-x0)*(y-y0)-(x-x0)*(y1-y0))/det
        const w0=1-w1-w2
        if(Math.min(w0,w1,w2)<-1e-7)continue
        const k=y*size+x
        u[k]=s[aa]*w0+s[bb]*w1+s[cc]*w2
        v[k]=1-(s[aa+1]*w0+s[bb+1]*w1+s[cc+1]*w2)
        if(remap)[u[k],v[k]]=remap(u[k],v[k])
        covered[k]=1
        if(offset)offset[k]=4*(i/3)
      }
    }
  }
  // Extend UV samples into the chart gutters before mip generation.
  for(let pass=1;pass<=padding;pass++)for(let i=0;i<n;i++){
    if(covered[i]!==pass)continue
    for(const j of [i-1,i+1,i-size,i+size]){
      if(covered[j]!==0||(Math.abs(i-j)===1&&Math.floor(i/size)!==Math.floor(j/size)))continue
      if(offset)offset[j]=offset[i]
      covered[j]=pass+1;u[j]=u[i];v[j]=v[i]
    }
  }
  return function transfer({data,size:width,height=width,channels,normal=false,directX=false,collar=false,chroma=false},background=0){
    if(!Number.isInteger(width)||width<1||!Number.isInteger(height)||height<1||
      (chroma&&(channels!==4||normal||collar))||(collar&&channels!==4)||(normal&&(!basis||channels<3))||![1,2,3,4].includes(channels)||data.length!==width*height*channels)
      throw Error('Invalid transfer pixels')
    const out=new Uint8Array(n*channels).fill(background)
    const green=directX?-1:1
    const byte=x=>Math.max(0,Math.min(255,Math.round(x+127.5)))
    for(let i=0;i<n;i++){
      const p=i*channels
      if(!covered[i]){
        if(normal){out[p]=out[p+1]=128;out[p+2]=255}
        if(chroma){out[p]=out[p+1]=128;out[p+2]=0;out[p+3]=255}
        continue
      }
      const x=Math.max(0,Math.min(width-1,u[i]*width-.5)),y=Math.max(0,Math.min(height-1,v[i]*height-.5))
      const l=Math.floor(x),t=Math.floor(y),dx=x-l,dy=y-t
      const a=(t*width+l)*channels,b=l===width-1?a:a+channels
      const step=t===height-1?0:width*channels
      if(chroma){
        // Interpolate log offsets weighted by confidence. Store unweighted
        // codes again so a converted file follows the same loading path.
        const l0=(1-dx)*(1-dy)*data[a+2],r0=dx*(1-dy)*data[b+2]
        const l1=(1-dx)*dy*data[a+step+2],r1=dx*dy*data[b+step+2]
        const confidence=l0+r0+l1+r1
        out[p+2]=Math.round(confidence);out[p+3]=255
        for(let j=0;j<2;j++)out[p+j]=out[p+2]?Math.round(
          (data[a+j]*l0+data[b+j]*r0+data[a+step+j]*l1+data[b+step+j]*r1)/confidence):128
        continue
      }
      for(let j=0;j<channels;j++){
        const top=data[a+j]*(1-dx)+data[b+j]*dx
        const bottom=data[a+step+j]*(1-dx)+data[b+step+j]*dx
        out[i*channels+j]=Math.round(top*(1-dy)+bottom*dy)
      }
      // Chest layers used the bottom edge of the previous face chart as
      // a feather mask. Carry that coverage in their unused alpha channel.
      if(collar)out[p+3]=Math.round(255*Math.max(0,Math.min(1,(v[i]/.985-.9)*10)))
      if(normal){
        const k=offset[i],nx=out[p]-127.5,ny=green*(out[p+1]-127.5)
        out[p]=byte(nx*basis[k]+ny*basis[k+1])
        out[p+1]=byte(green*(nx*basis[k+2]+ny*basis[k+3]))
      }
    }
    return {size,channels,data:out}
  }
}
