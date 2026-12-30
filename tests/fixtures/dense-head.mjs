import assert from 'node:assert/strict'
import {BufferAttribute,BufferGeometry,Vector3} from 'three'
import {HEAD} from '../../src/head/archive.js'
import {decodeWrap} from '../../src/head/wrap.js'
import {lipSeam} from '../../src/lips/seam.js'

// An ellipsoid with as many vertices as the head. No model is needed.
const rings=139,columns=173
export function globe(rings,columns,shape){
  const p=[...shape(new Vector3(0,1,0))],t=[]
  for(let r=1;r<=rings;r++)for(let c=0;c<columns;c++){
    const a=Math.PI*r/(rings+1),b=2*Math.PI*c/columns
    p.push(...shape(new Vector3(Math.sin(a)*Math.sin(b),Math.cos(a),Math.sin(a)*Math.cos(b))))
  }
  p.push(...shape(new Vector3(0,-1,0)))
  const at=(r,c)=>1+r*columns+c%columns,last=p.length/3-1
  for(let c=0;c<columns;c++){
    t.push(0,at(0,c),at(0,c+1),last,at(rings-1,c+1),at(rings-1,c))
    for(let r=0;r<rings-1;r++)t.push(at(r,c),at(r+1,c),at(r+1,c+1),at(r,c),at(r+1,c+1),at(r,c+1))
  }
  return {p:Float32Array.from(p),t:Uint32Array.from(t)}
}
export const size=new Vector3(75,110,90)
export const template=u=>u.multiply(size)
export function mesh(p,t){
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(p,3))
  g.setIndex(new BufferAttribute(t,1))
  return g
}
export function fixture(){
  const {p,t}=globe(rings,columns,template)
  assert.equal(p.length,3*HEAD)
  // Place landmark labels on two adjacent latitude bands. Unrelated random
  // labels would trace paths around the globe and falsely cut across cheeks.
  const permute=Uint32Array.from({length:HEAD},(_,i)=>i),mirror=new Map()
  for(const [row,line] of lipSeam.entries())for(const [k,id] of line.entries()){
    if(row&&k===line.length-1)continue
    const start=1+(96+2*row)*columns,at=start+k,other=k?start+columns-k:id
    permute[id]=at;permute[at]=id
    const v=p.slice(3*id,3*id+3)
    p.copyWithin(3*id,3*at,3*at+3)
    p.set(v,3*at)
    mirror.set(id,other);mirror.set(other,id)
  }
  for(let i=0;i<t.length;i++)t[i]=permute[t[i]]
  const anchor=Float32Array.from(p,(v,i)=>(v+[0,1602,55][i%3])/1000)
  const mask=Float64Array.from({length:HEAD},(_,i)=>Math.min(1,Math.max(0,(p[3*i+1]+100)/25)))
  const eye=globe(6,8,u=>u.multiplyScalar(6)),eyes=[30,-30].map(x=>eye.p.map((v,i)=>(v+[x,1612,95][i%3])/1000))
  const rig={
    canDetail:i=>mask[i]>=.9,
    mirrorVertex:i=>mirror.get(i)??i,
    apply({positions},head){
      const out=Float32Array.from(positions)
      if(head.wrap){
        const d=decodeWrap(head.wrap)
        for(let i=0;i<d.length;i++)out[i]+=.001*mask[i/3|0]*d[i]
      }
      return {positions:out,head:{anchor:out,eyeLeft:eyes[0],eyeRight:eyes[1],layout:{eyeLeft:eye.t,eyeRight:eye.t}}}
    }
  }
  const data={anchor,triangles:t},pose=head=>rig.apply({positions:anchor},head).positions
  return {data,rig,pose,mask}
}
