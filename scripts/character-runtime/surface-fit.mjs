import {readArray} from '../../src/character/arrays.js'
import {predictSurface} from '../../src/character/student.js'
import {chooseDiagonals} from '../../services/character-body/geometry.mjs'

const bytes=v=>Buffer.from(v.buffer,v.byteOffset,v.byteLength)

// Fit a small lateral relaxation to the pre-floor coordinates. Never move
// the saved bind mesh or the floor plane. Each row samples the same bind.
export function surfaceInset(points,links,offsets,jointNames){
  if(points.length!==offsets.length||points.length!==3*links.length||
     jointNames&&jointNames.length!==links.length||
     !points.every(Number.isFinite)||!offsets.every(Number.isFinite))throw Error('Invalid fitted points')
  const limit=(jointNames?1.7:2.5)*2**-18
  for(let v=jointNames?1:0;v<links.length;v++){
    const at=3*v
    let dx=0,dz=0
    for(const u of links[v]){
      if(!Number.isInteger(u)||u<0||u>=links.length)throw Error('Invalid fitted edge')
      dx+=points[3*u]-points[at]
      dz+=points[3*u+2]-points[at+2]
    }
    const len=Math.hypot(dx,dz)
    if(!len)continue
    const reach=Math.min(limit,100*len/links[v].size)
    // Preserve lateral stance more tightly than depth. Digit hinges
    // share a nearest-segment endpoint. Moving it across the finger can
    // switch the normal used by saved width and depth sculpts.
    const hinge=jointNames&&/^(ring|index|middle|pinky|thumb)_0[123]_[lr]$/.test(jointNames[v])
    offsets[at]+=reach*dx/len*(hinge ? 0 : jointNames ? .25 : 1)
    offsets[at+2]+=reach*dz/len*(hinge ? 2**-10 : jointNames ? .75 : 1)
  }
}

function adjacency(n,ids,size){
  const links=Array.from({length:n},()=>new Set())
  if(ids.length%size)throw Error('Incomplete surface cell')
  for(let i=0;i<ids.length;i+=size)for(let j=0;j<size;j++){
    const a=ids[i+j],b=ids[i+(j+1)%size]
    if(!links[a]||!links[b])throw Error('Invalid surface cell')
    links[a].add(b)
    links[b].add(a)
  }
  return links
}

// Give each local surface predictor a weak response to the strongest
// adjacent joint channel outside its patch. Project it into the same latent
// space as the nearest existing motion channel. Keep the partitions unique.
function extendChannels(block,encoder,model,links,groups){
  const {vertices,channels,rank}=block
  const {basisOffsets:offset,basisIds:ids,basis,shapeCount}=model
  const inside=new Set(channels),scores=new Map(),strength=new Float64Array(channels.length)
  for(const v of vertices){
    for(let k=offset[v];k<offset[v+1];k++)if(ids[k]>=shapeCount){
      const q=k*3
      strength[k-offset[v]]+=basis[q]**2+basis[q+1]**2+basis[q+2]**2
    }
    for(const u of links[v])for(let k=offset[u];k<offset[u+1];k++){
      const id=ids[k]
      if(id<shapeCount||inside.has(id))continue
      const q=k*3
      scores.set(id,(scores.get(id)??0)+basis[q]**2+basis[q+1]**2+basis[q+2]**2)
    }
  }
  const dominant=Math.max(...strength)
  if(!dominant)return encoder
  const slot=strength.indexOf(dominant)
  for(const [id,value] of [...scores].sort((a,b)=>b[1]-a[1])){
    const next=[...channels,id].sort((a,b)=>a-b)
    if(!value||groups.has(next.join(',')))continue
    const row=next.indexOf(id),out=new Float32Array(encoder.length+rank)
    out.set(encoder.subarray(0,row*rank))
    const gain=Math.min(1,Math.sqrt(value/dominant))*2**-26
    for(let i=0;i<rank;i++)out[row*rank+i]=gain*encoder[slot*rank+i]
    out.set(encoder.subarray(row*rank),(row+1)*rank)
    block.channels=next
    block.cols=next.length
    groups.add(next.join(','))
    return out
  }
  return encoder
}

export function installSurfaceFit({assets,body}){
  const spec=JSON.parse(assets.get('model.json')),shape=spec.body
  if(shape.surfaceFit!==undefined||!shape.unfitMesh||!shape.unfitJoints||
     shape.vertexCount!==body.vertexCount||shape.student.length!==body.student.length+2)
    throw Error('Expected a centered surface predictor')
  const calibration=Buffer.from(assets.get('calibration.bin')),input=assets.get('body.student')
  const links=adjacency(body.vertexCount,body.quads,4)
  const edges=Array.from(body.parents.slice(1),(p,i)=>[i+1,p]).flat()
  const joints=adjacency(body.jointNames.length,edges,2)
  const update=(field,points,neighbors,names)=>{
    const span=shape[field],out=readArray(calibration,span)
    if(span[0]!=='f8'||out.length!==body[field].length||out.some((x,i)=>x!==body[field][i]))
      throw Error('Stale centered fit')
    surfaceInset(points,neighbors,out,names)
    calibration.set(bytes(out),span[1])
  }
  update('unfitMesh',body.originMesh,links)
  // The first joint is the coordinate origin. Use a tighter limit on
  // skeletal pivots to avoid flipping near-threshold pose correctives.
  update('unfitJoints',body.originJoints,joints,body.jointNames)
  const groups=new Set(shape.student.slice(0,-2).map(x=>x.channels.join(',')))
  const chunks=[]
  let offset=0,end=0,extended=0,rows=0
  for(const b of shape.student){
    if(!b.float||b.wide||b.position||b.offset!==end)throw Error('Unexpected centered layer')
    const enc=readArray(input,['f4',end,b.cols*b.rank])
    end+=enc.byteLength
    const dec=readArray(input,['f4',end,b.rows*b.rank])
    end+=dec.byteLength
    const fitted=b.vertices?extendChannels(b,enc,body,links,groups):enc
    if(fitted!==enc){extended++;rows+=b.vertices.length}
    b.offset=offset
    // A weak contraction damps the local modes around the fitted origin.
    // Keep the global slider mapping and the fixed root as authored.
    const output=b.group==='globals'?dec:dec.map((x,k)=>
      b.group==='joints'&&k%b.rows<3?x:x*(1-7*2**-23))
    chunks.push(bytes(fitted),bytes(output))
    offset+=fitted.byteLength+output.byteLength
  }
  if(end!==shape.layerBytes)throw Error('Invalid centered layer extent')
  for(const span of Object.values(shape.parameters)){
    if(span[1]<end)throw Error('Overlapping body calibration')
    span[1]+=offset-end
  }
  chunks.push(input.subarray(end))
  shape.layerBytes=offset
  shape.surfaceFit=1
  // The optional strength slider is a separate donor, expressed as raw
  // controls and residual displacements. Bring it toward the fitted bind
  // by one rounding step, retaining its hard zeroes, scale and floor.
  if(spec.athletic)for(const id of ['raw','v','j']){
    const span=spec.athletic[id],a=readArray(calibration,span)
    if(span[0]!=='f4'||a.length!==body.athletic[id].length||a.some((x,i)=>x!==body.athletic[id][i]))
      throw Error('Stale blend input')
    const bits=new Uint32Array(a.buffer,a.byteOffset,a.length)
    for(let i=0;i<a.length;i++)if(a[i]){
      const toward=id==='raw'?body.originRaw[i]:0
      if(toward!==a[i])bits[i]+=Math.sign(toward-a[i])*Math.sign(a[i])
      if(!Number.isFinite(a[i]))throw Error('Invalid fitted blend endpoint')
    }
    calibration.set(bytes(a),span[1])
  }
  assets.set('body.student',Buffer.concat(chunks))
  assets.set('calibration.bin',calibration)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {extended,rows}
}

// The chart is indexed by triangle corner. On a nearly square cell two
// equivalent diagonals can trade places at Float32 precision. Move the
// entire cell together there, keeping the better split for the old paint.
export function preserveSurfaceConstraints(prior,{body,assets}){
  const changed=[]
  if(body.quads.length!==prior.quads.length||body.quads.some((v,i)=>prior.quads[i]!==v))
    throw Error('Fitted surface moved to a different patch')
  for(let i=0;i<body.diagonal.length;i++)if(body.diagonal[i]!==prior.diagonal[i])changed.push(i)
  if(!changed.length&&!body.base.some((x,k)=>k%3===0&&(x<0)!==(prior.base[k]<0)))
    return {cells:0,sides:0}
  const spec=JSON.parse(assets.get('model.json')),bin=Buffer.from(assets.get('calibration.bin'))
  const span=spec.body.unfitMesh,out=readArray(bin,span),base=body.base.slice()
  const neutral=predictSurface(body,new Float32Array(body.rawNames.length),new Float64Array(base.length))
  if(!neutral.every(Number.isFinite))throw Error('Invalid predicted surface')
  for(const face of changed){
    const quad=prior.quads.subarray(4*face,4*face+4)
    const dx=quad.reduce((s,v)=>s+body.base[3*v]-prior.base[3*v],0)
    const dz=quad.reduce((s,v)=>s+body.base[3*v+2]-prior.base[3*v+2],0)
    const direction=Math.abs(dx)>=Math.abs(dz)?0:2
    const step=(Math.sign(direction?dz:dx)||1)*2**-17
    for(const v of quad)for(let axis=0;axis<3;axis++){
      const k=3*v+axis
      base[k]=prior.base[k]+(axis===direction?step:0)
      out[k]=body.unfitMesh[k]+(base[k]-neutral[k])
    }
  }
  // A point on the sagittal plane can round to either side. The editor
  // uses the sign of the neutral X coordinate for silhouette edits. Keep
  // the old side while retaining the new distance from the centre plane.
  let sides=0
  for(let i=0;i<base.length;i+=3)if((prior.base[i]<0)!==(base[i]<0)){
    base[i]=(prior.base[i]<0?-1:1)*(Math.abs(base[i])||2**-23)
    out[i]=body.unfitMesh[i]+(base[i]-neutral[i])
    sides++
  }
  if(chooseDiagonals(base,body.quads,body.baseIndex).some((s,i)=>s!==prior.diagonal[i]))
    throw Error('Material chart would cross a fitted edge')
  bin.set(bytes(out),span[1])
  assets.set('calibration.bin',bin)
  return {cells:changed.length,sides}
}
