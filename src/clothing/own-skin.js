// A garment that carries its own bone weights and follows the body's joints.
// Points and bind joints are in metres, in one bind space. Influences are
// little-endian uint16 pairs of a record joint and its weight.
const version=1
const maxJoints=1024,maxInfluences=12,maxVertices=40000,maxHidden=200000

const fail=message=>{throw Error(message)}
const record=x=>x&&typeof x==='object'&&!Array.isArray(x)

// The length is checked before anything is decoded.
function decode(text,size,what){
  if(typeof text!=='string'||text.length!==4*Math.ceil(size/3)||!/^[A-Za-z0-9+/]*={0,2}$/.test(text))fail(what)
  const raw=atob(text)
  if(raw.length!==size)fail(what)
  const bytes=new Uint8Array(size)
  for(let i=0;i<size;i++)bytes[i]=raw.charCodeAt(i)
  return new DataView(bytes.buffer)
}
function words(view,width=2){
  const out=new (width===2?Uint16Array:Uint32Array)(view.byteLength/width)
  for(let i=0;i<out.length;i++)out[i]=width===2?view.getUint16(2*i,true):view.getUint32(4*i,true)
  return out
}

const decoded=new WeakMap()
// A clone (undo, duplicate, a worker message) arrives without its decoded data.
function lookup(skin,vertices){
  let data=decoded.get(skin)
  if(!data)decoded.set(skin,data=parse(skin,vertices).data)
  return data
}
export function readSkin(input,vertices){
  const {result,data}=parse(input,vertices)
  decoded.set(result,data)
  return result
}
function parse(input,vertices){
  if(!record(input)||input.version!==version)fail('Use a version 1 skin record.')
  const {joints,bindJoints,influences,indices,weights,meshVertex,hidden}=input
  if(!Number.isInteger(vertices)||vertices<3||vertices>maxVertices)fail('Invalid skinned vertex count.')
  if(!Array.isArray(joints)||!joints.length||joints.length>maxJoints||
    !joints.every(name=>typeof name==='string'&&name&&name.length<=64)||new Set(joints).size!==joints.length)
    fail('Invalid skin joint names.')
  if(!Array.isArray(bindJoints)||bindJoints.length!==joints.length*3||
    !bindJoints.every(v=>Number.isFinite(v)&&Math.abs(v)<=4))fail('Invalid skin bind joints.')
  if(!Number.isInteger(influences)||influences<1||influences>maxInfluences)fail('Use 1 to 12 skin influences.')
  const count=vertices*influences,size=2*count
  const ids=words(decode(indices,size,'Skin indices do not match the mesh.'))
  const raw=words(decode(weights,size,'Skin weights do not match the mesh.'))
  const share=new Float32Array(count)
  for(let i=0;i<count;i+=influences){
    let sum=0
    for(let k=i;k<i+influences;k++){
      if(ids[k]>=joints.length)fail('A skin index names no joint.')
      sum+=raw[k]
    }
    if(!sum)fail('A skinned vertex has no weight.')
    for(let k=i;k<i+influences;k++)share[k]=raw[k]/sum
  }
  const result={version,joints:joints.slice(),bindJoints:bindJoints.slice(),influences,indices,weights}
  let mesh=null
  if(meshVertex!==undefined){
    mesh=words(decode(meshVertex,4*vertices,'The mesh vertex map does not match the mesh.'),4)
    if(mesh.some(id=>id>=vertices))fail('The mesh vertex map is outside the mesh.')
    result.meshVertex=meshVertex
  }
  if(hidden!==undefined){
    if(!record(hidden)||!Number.isInteger(hidden.count)||hidden.count<1||hidden.count>maxHidden)fail('Invalid hidden vertex bits.')
    decode(hidden.bits,Math.ceil(hidden.count/8),'Hidden vertex bits do not match their count.')
    result.hidden={count:hidden.count,bits:hidden.bits}
  }
  return {result,data:{ids,share,mesh}}
}

// What only the current character can tell. Returns a message, or ''.
export function skinProblem(body,{joints}){
  const names=new Set(body.jointNames)
  const missing=joints.find(name=>!names.has(name))
  return missing===undefined?'':'This character has no '+missing+' joint. The skinned garment cannot be worn by it.'
}

function rotate(out,[x,y,z,w]){
  out[0]=1-2*(y*y+z*z);out[1]=2*(x*y-z*w);out[2]=2*(x*z+y*w)
  out[3]=2*(x*y+z*w);out[4]=1-2*(x*x+z*z);out[5]=2*(y*z-x*w)
  out[6]=2*(x*z-y*w);out[7]=2*(y*z+x*w);out[8]=1-2*(x*x+y*y)
}

// Returns move(frame, bound points, out). Each joint moves by
// L = R_frame R_src^-1 M_src about its bind position. M_src is the linear part
// of the source skin matrix, which keeps corrective scale and shear.
export function ownSkin(body,skin,vertices){
  const {ids,share}=lookup(skin,vertices)
  const {joints,bindJoints,influences}=skin
  const map=joints.map(name=>body.jointNames.indexOf(name))
  const palette=new Float64Array(map.length*12)
  const a=new Float64Array(9),b=new Float64Array(9),turn=new Float64Array(9)
  return (frame,points,out)=>{
    const src=frame.skinMatrices?frame:frame.posed
    const base=src?src.rotations:frame.restRotations
    const m=src?.skinMatrices
    for(let k=0;k<map.length;k++){
      const j=map[k],o=12*k
      rotate(a,frame.rotations.subarray(4*j,4*j+4))
      rotate(b,base.subarray(4*j,4*j+4))
      for(let r=0;r<3;r++)for(let c=0;c<3;c++)
        turn[3*r+c]=a[3*r]*b[3*c]+a[3*r+1]*b[3*c+1]+a[3*r+2]*b[3*c+2]
      for(let r=0;r<3;r++){
        for(let c=0;c<3;c++)palette[o+4*r+c]=m?
          turn[3*r]*m[12*j+c]+turn[3*r+1]*m[12*j+4+c]+turn[3*r+2]*m[12*j+8+c]:turn[3*r+c]
        palette[o+4*r+3]=frame.joints[3*j+r]-palette[o+4*r]*bindJoints[3*k]-
          palette[o+4*r+1]*bindJoints[3*k+1]-palette[o+4*r+2]*bindJoints[3*k+2]
      }
    }
    for(let i=0;i<points.length;i+=3){
      const x=points[i],y=points[i+1],z=points[i+2]
      let u=0,v=0,w=0
      for(let h=i/3*influences,end=h+influences;h<end;h++){
        const weight=share[h]
        if(!weight)continue
        const p=12*ids[h]
        u+=weight*(palette[p]*x+palette[p+1]*y+palette[p+2]*z+palette[p+3])
        v+=weight*(palette[p+4]*x+palette[p+5]*y+palette[p+6]*z+palette[p+7])
        w+=weight*(palette[p+8]*x+palette[p+9]*y+palette[p+10]*z+palette[p+11])
      }
      out[i]=u;out[i+1]=v;out[i+2]=w
    }
    return out
  }
}

// UV seams split one mesh vertex into several. Give them one normal.
export function seamNormals(skin,normals){
  const {mesh}=lookup(skin,normals.length/3)
  if(!mesh)return
  const sum=new Float32Array(mesh.length*3)
  for(let i=0;i<mesh.length;i++)for(let j=0;j<3;j++)sum[3*mesh[i]+j]+=normals[3*i+j]
  for(let i=0;i<mesh.length;i++){
    const k=3*mesh[i],length=Math.hypot(sum[k],sum[k+1],sum[k+2])||1
    for(let j=0;j<3;j++)normals[3*i+j]=sum[k+j]/length
  }
}

// Exports without the worn mesh. Every other kind is blocked, a later one too.
const bodyOnly=new Set(['csv','maps','faceMaps','faceCurves','bodyState','faceState','templates'])
// Only visible layers contribute a mesh to the model.
export function skinExportBlock(items,kind){
  if(bodyOnly.has(kind)||!items?.some(item=>item.visible!==false&&item.geometry?.skin))return
  return 'A garment with its own skin weights cannot be exported in a model. Hide it before exporting, or save the project.'
}
