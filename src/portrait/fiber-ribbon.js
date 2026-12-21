import * as T from 'three'

const attribute=(n,size,dynamic=false)=>{
  const attr=new T.BufferAttribute(new Float32Array(n*size),size)
  return dynamic?attr.setUsage(T.DynamicDrawUsage):attr
}

// Each curve sample carries a pair of vertices across the shaft. A
// one-segment ribbon can also carry a contact mark at a follicle.
export function ribbonGeometry(n,segments,quad=false){
  const g=new T.BufferGeometry(),count=n*(segments+1)*2
  const uv=attribute(count,2)
  const index=count>65535?new Uint32Array(n*segments*6):new Uint16Array(n*segments*6)
  for(let i=0,v=0,k=0;i<n;i++)for(let j=0;j<=segments;j++,v+=2){
    uv.setXY(v,0,j/segments)
    uv.setXY(v+1,1,j/segments)
    if(j<segments){
      index[k++]=v;index[k++]=v+2;index[k++]=v+1
      index[k++]=v+1;index[k++]=v+2;index[k++]=v+3
    }
  }
  g.setAttribute('position',attribute(count,3,true))
  if(quad)g.setAttribute('attenuation',attribute(count,3))
  else{
    g.setAttribute('normal',attribute(count,3,true))
    g.setAttribute('color',attribute(count,4))
  }
  g.setAttribute('uv',uv)
  g.setIndex(new T.BufferAttribute(index,1))
  g.setDrawRange(0,index.length)
  return g
}
