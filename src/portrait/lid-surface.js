// Build the occlusion patch and the meniscus from the current lid margins.
// Positions are in the same frame as the eye meshes. Nothing is attached
// to a fixed expression or a particular eyeball radius.
import {Vector3} from 'three'
import {contourSamples} from '../character/contour-samples.js'

function grid(columns,rows,strips,uvAt,reverse,pinEnds=false){
  const n=columns*rows*strips
  if(n>65535)throw Error('Excessive eye resolution.')
  const uv=new Float32Array(2*n),faces=[]
  for(let p=0;p<strips;p++)for(let j=0;j<rows;j++)for(let i=0;i<columns;i++){
    const a=(p*rows+j)*columns+i
    uv.set(uvAt(i/(columns-1),j/(rows-1),p),2*a)
    if(i+1===columns||j+1===rows)continue
    const b=a+1,c=a+columns,d=c+1
    const flipped=reverse(p)
    if(!pinEnds||i!==0)faces.push(a,flipped?c:b,flipped?b:c)
    if(!pinEnds||i!==columns-2)faces.push(b,flipped?c:d,flipped?d:c)
  }
  return {ids:Uint16Array.from({length:n},(_,i)=>i),uv,triangles:Uint16Array.from(faces)}
}
export function lidSurface(curves){
  const edge=name=>curves.find(c=>c.name==='crv_'+name)
  const eyes=['left','right'].map(side=>['upper','lower'].map(lid=>({
    outer:edge('outer_eyelid_edge_'+side+'_'+lid),
    inner:edge('eyelid_'+lid+'_'+side[0])
  })))
  const n=eyes[0][0].outer?.indices?.length??0
  if(n<3||eyes.flat().some(r=>r.inner?.indices?.length!==n||r.outer?.indices?.length!==n))
    throw Error('Incomplete eyelid curves.')
  const rows=11,steps=4
  const shell=grid(n,rows,2,(u,v)=>{
    const taper=Math.min(1,6*u,6*(1-u))
    return [u,.5+(v-.5)*taper]
  },p=>p===1,true)
  const tear=grid(n,steps,4,(u,v,p)=>[.44+.04*(p%2?-v:v),u],p=>p===1||p===2)
  function fit(anchor,left,right){
    const patch=new Float32Array(3*shell.ids.length),film=new Float32Array(3*tear.ids.length)
    const tmp=new Vector3(),point=new Vector3(),center=new Vector3(),forward=new Vector3()
    for(const [side,rims] of eyes.entries()){
      const globe=side?right:left
      center.set(0,0,0)
      for(let j=0;j<globe.length;j+=3)center.add(tmp.fromArray(globe,j))
      center.multiplyScalar(3/globe.length)
      const [up,down]=rims.map(({inner,outer})=>[contourSamples(outer,anchor),contourSamples(inner,anchor)])
      const mid=Math.floor(n/2)
      forward.addVectors(up[0][mid],down[0][mid]).multiplyScalar(.5).sub(center).normalize()
      const span=up[0][0].distanceTo(up[0][n-1])
      for(let i=0;i<n;i++){
        const top=up[0][i],bottom=down[0][i]
        const gap=top.distanceTo(bottom)
        // Sagitta of the globe at a chord across the open lid. Clamping
        // the chord keeps the patch against the skin through a blink.
        const radius=Math.max(.4*span,.5*(top.distanceTo(center)+bottom.distanceTo(center)))
        const sag=radius-Math.sqrt(Math.max(0,radius*radius-.25*gap*gap))
        for(let j=0;j<rows;j++){
          const t=j/(rows-1)
          point.lerpVectors(top,bottom,t).addScaledVector(forward,4*t*(1-t)*sag)
          point.toArray(patch,3*((side*rows+j)*n+i))
        }
        for(const [k,lip] of [up,down].entries()){
          const margin=lip[1][i],outer=lip[0][i],other=(k?up:down)[1][i]
          const width=Math.min(.023*span,.18*other.distanceTo(margin))
          tmp.subVectors(other,margin).normalize()
          for(let j=0;j<steps;j++){
            const t=j/(steps-1)
            point.lerpVectors(outer,margin,.45+.55*t).addScaledVector(tmp,t*width)
            point.addScaledVector(forward,width*(.45*t+1.5*t*(1-t)))
            point.toArray(film,3*(((side*2+k)*steps+j)*n+i))
          }
        }
      }
    }
    return {shell:patch,tear:film}
  }
  return {shell,tear,fit}
}
