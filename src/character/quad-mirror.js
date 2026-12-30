import {surfaceMirror} from './surface-mirror.js'

// The fitted bind is centered on X. Its midline contains shared edges
// whose endpoints reflect to themselves. A single such edge determines
// the reflection of the entire connected, consistently wound quad sheet.
const corner=(i,step=1)=>i-i%4+(i+step)%4
export function quadMirror({originMesh:p,quads:q},n){
  if(!Number.isInteger(n)||n<4||n>65536||p.length%3||p.length<3*n||!q.length||q.length%4)
    throw Error('Invalid symmetry dimensions')
  const edges=new Map()
  let radius=0
  for(let i=0;i<n;i++)radius=Math.max(radius,Math.abs(p[3*i]))
  if(!(radius>0&&Number.isFinite(radius)))throw Error('Invalid symmetry extent')
  let seed=-1,best=Infinity
  for(let i=0;i<q.length;i+=4){
    if(q[i]>=n||q[i+1]>=n||q[i+2]>=n||q[i+3]>=n)continue
    for(let j=i;j<i+4;j++){
      const a=q[j],b=q[corner(j)],key=a*n+b
      if(!Number.isInteger(a)||a<0||a===b||edges.has(key))throw Error('Invalid oriented symmetry edge')
      edges.set(key,j)
      if(!edges.has(b*n+a))continue
      const d=Math.max(Math.abs(p[3*a]),Math.abs(p[3*b]))
      if(d<best){best=d;seed=j}
    }
  }
  if(seed<0)throw Error('Missing symmetry seam')
  const mirror=new Int32Array(n).fill(-1)
  function pair(a,b){
    if(mirror[a]>=0&&mirror[a]!==b||mirror[b]>=0&&mirror[b]!==a)
      throw Error('Inconsistent symmetry pairing')
    // Allow the small residual asymmetry of a fitted pose. A wrong seam
    // or a disconnected section must never produce a usable wrong map.
    const i=3*a,j=3*b
    if(!(Math.hypot(p[i]+p[j],p[i+1]-p[j+1],p[i+2]-p[j+2])<radius/128))
      throw Error('Invalid reflected bind')
    mirror[a]=b
    mirror[b]=a
  }
  pair(q[seed],q[seed])
  pair(q[corner(seed)],q[corner(seed)])
  const queue=[seed],seen=new Uint8Array(q.length/4)
  for(const e of queue){
    if(seen[e>>2])continue
    seen[e>>2]=1
    // Reflection reverses winding. Once the first edge is known, the
    // other two corners pair in reverse order on the opposite quad.
    const reflected=edges.get(mirror[q[corner(e)]]*n+mirror[q[e]])
    if(reflected===undefined)throw Error('Missing reflected quad')
    pair(q[corner(e,2)],q[corner(reflected,3)])
    pair(q[corner(e,3)],q[corner(reflected,2)])
    for(let k=0;k<4;k++){
      const next=edges.get(q[corner(e,k+1)]*n+q[corner(e,k)])
      if(next!==undefined&&!seen[next>>2])queue.push(next)
    }
  }
  if(mirror.includes(-1))throw Error('Disconnected symmetry surface')
  return Uint16Array.from(mirror)
}

export function mappedPortrait(card,body,count){
  if(card.surfaceMirror!==undefined){
    if(card.surfaceMirror!==1||Object.hasOwn(card,'quadMirror')||Object.hasOwn(card,'mirror'))
      throw Error('Invalid symmetry source')
    return {...card,symmetry:surfaceMirror(body,count)}
  }
  if(card.quadMirror===undefined)return card
  if(card.quadMirror!==1||Object.hasOwn(card,'mirror'))throw Error('Invalid symmetry source')
  return {...card,mirror:quadMirror(body,count)}
}
