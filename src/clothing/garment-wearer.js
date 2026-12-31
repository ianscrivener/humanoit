// The body and pose a skinned garment was made on. The garment's coordinates
// are in that pose, so it can be refitted from there to another body. The
// record holds the wearer's skin: it never goes into a garment file or a
// community preset, and the website keeps it in no outfit.
// stretch-fit.js reaches this file through project-geometry.js. Don't import it.
const version=1
const step=.0001 // metres per int16 step
const maxVertices=200000,maxJoints=1024

const fail=message=>{throw Error(message)}

// Writes the record for tools and tests. Metres in, as a posed frame. The refit
// uses the positions only. Joints and rotations are checked but not used.
export function encodeWearer({positions,joints,rotations}){
  const bytes=new Uint8Array(positions.length*2),view=new DataView(bytes.buffer)
  for(let i=0;i<positions.length;i++){
    const value=Math.round(positions[i]/step)
    if(!(Math.abs(value)<=32767))fail('A wearer vertex is outside the 3.2 m record range.')
    view.setInt16(2*i,value,true)
  }
  let text=''
  for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768))
  // No negative zero: JSON would not give it back.
  const round=values=>Array.from(values,v=>Math.round(v*1e6)/1e6||0)
  return {version,count:positions.length/3,positions:btoa(text),joints:round(joints),rotations:round(rotations)}
}

function decode({count,positions}){
  const text=atob(positions),out=new Float32Array(count*3)
  for(let i=0;i<out.length;i++){
    const value=text.charCodeAt(2*i)|text.charCodeAt(2*i+1)<<8
    out[i]=(value<<16>>16)*step
  }
  return out
}

export function readWearer(input){
  if(!input||typeof input!=='object'||input.version!==version)fail('Use a version 1 wearer record.')
  const {count,positions,joints,rotations}=input
  if(!Number.isInteger(count)||count<3||count>maxVertices)fail('Invalid wearer vertex count.')
  if(typeof positions!=='string'||positions.length!==4*Math.ceil(count*2)||!/^[A-Za-z0-9+/]+={0,2}$/.test(positions)||
    positions.indexOf('=')>=0&&positions.indexOf('=')<positions.length-2||atob(positions).length!==count*6)
    fail('Wearer positions do not match the vertex count.')
  const n=joints?.length/3
  if(!Array.isArray(joints)||!Number.isInteger(n)||n<1||n>maxJoints||!joints.every(v=>Number.isFinite(v)&&Math.abs(v)<=4))
    fail('Invalid wearer joints.')
  if(!Array.isArray(rotations)||rotations.length!==n*4||!rotations.every(Number.isFinite))fail('Invalid wearer rotations.')
  for(let i=0;i<rotations.length;i+=4){
    if(!(Math.abs(Math.hypot(rotations[i],rotations[i+1],rotations[i+2],rotations[i+3])-1)<.01))
      fail('Invalid wearer rotations.')
  }
  const result={version,count,positions,joints:joints.slice(),rotations:rotations.slice()}
  const points=decode(result)
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<points.length;i++){
    low[i%3]=Math.min(low[i%3],points[i])
    high[i%3]=Math.max(high[i%3],points[i])
  }
  const height=high[1]-low[1]
  if(!(height>=.5&&height<=2.6&&height>1.5*(high[2]-low[2])))fail('The wearer must stand upright, 0.5 to 2.6 m tall.')
  if(Math.abs(low[0]+high[0])>.3||Math.abs(low[2]+high[2])>.6)fail('The wearer must be centred on the floor origin.')
  if(Math.abs(low[1])>.05)fail('The wearer must stand on the floor.')
  return result
}

// What only the current character can tell. Returns a message, or ''.
export function wearerProblem(body,{count,joints},vertexCount){
  if(count!==vertexCount)return 'Fitted on a body with another vertex count. It cannot be worn by this character.'
  if(joints.length!==body.jointNames.length*3)return 'Fitted on a body with another skeleton. It cannot be worn by this character.'
  return ''
}

const decoded=new WeakMap()
// The reference for refitting: the wearer's vertices.
export function wearerRef(geometry){
  let points=decoded.get(geometry)
  if(!points)decoded.set(geometry,points=decode(geometry.wearer))
  return points
}

// Files that leave the project must not take the wearer's body with them.
export function checkPortable(items){
  if(items.some(item=>item.geometry?.wearer))
    fail('A fitted garment carries the shape of its wearer and cannot be exported. Save the project instead.')
}
