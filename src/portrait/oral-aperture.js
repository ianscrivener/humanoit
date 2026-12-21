import {lipSeam} from '../lips/seam.js'

// Sample both posed lip margins at the same X positions. The two paths
// stretch independently, particularly during one-sided smiles. Work in the
// same head-local metres as the oral material. No occlusion is baked.
const intervals=12
export function oralAperture(mirrorVertex){
  const rim=new Float32Array((intervals+1)*4)
  const span={value:0}
  const paths=mirrorVertex&&lipSeam.map(row=>
    [...row.slice(1).reverse().map(i=>mirrorVertex(i)),...row].map(i=>3*i))
  const extent=paths&&Math.max(...paths.flat())+2
  function update(a,centre,enabled){
    span.value=0
    if(!enabled||!paths||!(extent<a.length))return
    const half=.5*Math.abs(a[paths[0][0]]-a[paths[0].at(-1)])
    if(!(half>.002))return
    for(let side=0;side<2;side++){
      const path=paths[side],sign=Math.sign(a[path.at(-1)]-a[path[0]])
      if(!sign)return
      let k=1
      for(let i=0;i<=intervals;i++){
        const x=centre.x+sign*half*(2*i/intervals-1)
        while(k<path.length-1&&sign*(a[path[k]]-x)<0)k++
        const l=path[k-1],r=path[k]
        const t=Math.max(0,Math.min(1,(x-a[l])/(a[r]-a[l]||1)))
        const j=4*(sign>0?i:intervals-i)+side
        rim[j]=a[l+1]+t*(a[r+1]-a[l+1])-centre.y
        rim[j+2]=a[l+2]+t*(a[r+2]-a[l+2])-centre.z
        if(!Number.isFinite(rim[j]+rim[j+2]))return
      }
    }
    span.value=half
  }
  return {rim,span,update}
}

export const apertureGLSL=`
  uniform float oralSpan;
  uniform vec4 oralRim[${intervals+1}];
  vec4 marginAt(float x){
    float u=clamp(.5+.5*x/oralSpan,0.,1.)*${intervals}.;
    int i=min(int(u),${intervals-1});
    return mix(oralRim[i],oralRim[i+1],u-float(i));
  }
  // Project towards each light independently. Correct the plane for the
  // depth of each roll, and widen the penumbra towards the back of the mouth.
  float lipOpening(vec3 ray,vec2 hit){
    vec4 rim=marginAt(mix(localMouth.x,hit.x,.72));
    vec2 shift=ray.xy/max(.12,ray.z);
    vec2 depth=max(vec2(0.),rim.zw-localMouth.z);
    vec2 x=localMouth.x+depth*shift.x;
    vec2 y=localMouth.y+depth*shift.y;
    vec2 radius=.0018+.34*max(depth,vec2(-localMouth.z));
    // The light covers finite area. At the corners take a sample toward
    // the interior, fading smoothly as the projected cone leaves the rim.
    float pen=max(radius.x,radius.y);
    float reach=max(0.,oralSpan-.53*pen);
    vec2 sampleX=clamp(x,-reach,reach);
    vec2 bounds=vec2(marginAt(sampleX.x).x,marginAt(sampleX.y).y);
    vec2 through=smoothstep(-radius,radius,(bounds-y)*vec2(1.,-1.));
    float side=1.-smoothstep(oralSpan-pen,oralSpan+pen,max(abs(x.x),abs(x.y)));
    float area=smoothstep(.0,.001+.8*pen,bounds.x-bounds.y);
    return side*through.x*through.y*area;
  }
`
