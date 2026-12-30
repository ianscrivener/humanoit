// Transport secondary muscle/tendon sheets by a smooth field in material
// space. Nearby points can see different skin triangles (or different
// phalanges) even though they are two faces of one thin tendon. Average
// displacement, not position: this preserves the spacing of those faces.
export function coverTransport(points,cell=.006){
  const keys=new Map(),stride=27
  const index=new Uint32Array(points.length/3*stride)
  const weight=new Float32Array(index.length)
  const basis=x=>[.5*(.5-x)**2,.75-x*x,.5*(.5+x)**2]
  let n=0
  for(let i=0;i<points.length;i+=3){
    const x=points[i]/cell,y=points[i+1]/cell,z=points[i+2]/cell
    const a=Math.round(x),b=Math.round(y),c=Math.round(z)
    const u=basis(x-a),v=basis(y-b),w=basis(z-c)
    for(let l=0;l<3;l++)for(let j=0;j<3;j++)for(let k=0;k<3;k++){
      const id=a+k+2048*(b+j+2048*(c+l))
      if(!keys.has(id))keys.set(id,keys.size)
      index[n]=keys.get(id)
      weight[n++]=u[k]*v[j]*w[l]
    }
  }
  const sum=new Float64Array(keys.size)
  const field=new Float64Array(3*keys.size),goal=new Float32Array(points.length)
  for(let j=0;j<n;j++)sum[index[j]]+=weight[j]
  for(let j=0;j<n;j++)index[j]*=3
  return {goal,apply(p){
    field.fill(0)
    for(let i=0,j=0;i<p.length;i+=3){
      const dx=goal[i]-p[i],dy=goal[i+1]-p[i+1],dz=goal[i+2]-p[i+2]
      if(dx===0&&dy===0&&dz===0){j+=stride;continue}
      for(let end=j+stride;j<end;j++){
        const h=index[j],w=weight[j]
        field[h]+=dx*w
        field[h+1]+=dy*w
        field[h+2]+=dz*w
      }
    }
    for(let h=0,i=0;i<sum.length;h+=3,i++){
      const s=1/Math.max(1e-8,sum[i])
      field[h]*=s;field[h+1]*=s;field[h+2]*=s
    }
    for(let i=0,j=0;i<p.length;i+=3){
      let x=p[i],y=p[i+1],z=p[i+2]
      for(let end=j+stride;j<end;j++){
        const h=index[j],w=weight[j]
        x+=field[h]*w
        y+=field[h+1]*w
        z+=field[h+2]*w
      }
      p[i]=x;p[i+1]=y;p[i+2]=z
    }
  }}
}
