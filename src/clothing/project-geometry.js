import {Quaternion,Vector3} from 'three'
import {readShoe,shoeParts} from './shoe-sections.js'

// Local geometry is inert project data. It never names a file, shader,
// external buffer or script. Author one shoe and fit each side separately.
const anchors=new Set(['head','neck_01','spine_03','pelvis','hand_l','hand_r','foot_l','foot_r'])
const record=x=>x&&typeof x==='object'&&!Array.isArray(x)
const validRegion=key=>typeof key==='string'&&/^[A-Za-z][\w-]{0,39}$/.test(key)&&
  !(key in Object.prototype)&&key!=='whole'&&key!=='prototype'
function numbers(values,n,bound){
  if(!Array.isArray(values)||values.length!==n)throw Error('Wrong number of project mesh coordinates.')
  for(const value of values)if(!Number.isFinite(value)||Math.abs(value)>bound)throw Error('Invalid project mesh coordinates.')
  return values.slice()
}

function readPart(part){
  if(!record(part)||!validRegion(part.region))throw Error('Give each mesh part a valid region name.')
  const {region,indices}=part,n=part.positions?.length/3
  if(!Number.isInteger(n)||n<3||!Array.isArray(indices)||indices.length<3||indices.length%3)
    throw Error('Use XYZ vertex triples and triangle index triples.')
  const positions=numbers(part.positions,n*3,2000)
  const uv=part.uv===undefined?null:numbers(part.uv,2*n,1e5)
  const used=new Set()
  for(const id of indices){
    if(!Number.isInteger(id)||id<0||id>=n)throw Error('Project mesh index is outside its part.')
    used.add(id)
  }
  if(used.size!==n)throw Error('Remove unused vertices from the project mesh.')
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  for(let i=0;i<indices.length;i+=3){
    a.fromArray(positions,indices[i]*3)
    b.fromArray(positions,indices[i+1]*3).sub(a)
    c.fromArray(positions,indices[i+2]*3).sub(a)
    if(b.cross(c).lengthSq()<1e-12)throw Error('Remove degenerate project mesh triangles.')
  }
  return {region,positions,indices:indices.slice(),...(uv&&{uv})}
}

const generated=new WeakMap()
function meshParts({shoe,parts}){
  if(!shoe)return parts
  let built=generated.get(shoe)
  if(!built)generated.set(shoe,built=shoeParts(shoe))
  return built.concat(parts)
}

export function readProjectGeometry(type,input){
  if(!record(input)||input.version!==1)throw Error('Use version 1 project geometry.')
  const shoes=type==='projectShoes'
  const flexible=type==='projectGarment'
  if(!shoes&&!flexible&&!anchors.has(input.anchor))throw Error('Choose a supported object joint.')
  if(!shoes&&(input.shoe!==undefined||input.closed!==undefined)||(shoes||flexible)&&input.anchor!==undefined)
    throw Error('Only projectProp takes an anchor. Only projectShoes takes shoe sections or closed.')
  if(input.closed!==undefined&&typeof input.closed!=='boolean')throw Error('Use a boolean for closed footwear.')
  const raw=input.parts===undefined?[]:input.parts
  if(!Array.isArray(raw)||raw.length>24)throw Error('Use at most 24 project mesh parts.')
  const geometry={version:1,parts:[]}
  if(shoes){
    geometry.closed=input.closed===true
    if(input.shoe!==undefined){
      if(!record(input.shoe))throw Error('Invalid shoe sections.')
      geometry.shoe=readShoe(input.shoe)
    }
  }else if(!flexible)geometry.anchor=input.anchor
  const pieces=meshParts(geometry).concat(raw)
  if(!pieces.length)throw Error('Provide project mesh parts or shoe sections.')
  let vertices=0,triangles=0
  for(const part of pieces){
    if(!Array.isArray(part?.positions)||!Array.isArray(part.indices))throw Error('Provide positions and indices for each part.')
    vertices+=part.positions.length/3
    triangles+=part.indices.length/3
    if(vertices>40000||triangles>80000)throw Error('Limit a project mesh to 40,000 vertices and 80,000 triangles before mirroring.')
  }
  geometry.parts=raw.map(readPart)
  return geometry
}

export function meshRegions({shoe,parts}){
  const names=new Set(shoe?['upper','lining','sole']:[])
  if(shoe?.heel)names.add('heel')
  for(const {region} of parts)names.add(region)
  return names
}

// New imports only. Existing projects retain their original joint frame.
// A garment name can also qualify a rigid component, e.g. "suit buttons".
export class RigidClothingError extends Error{}
export function checkRigidObject(item){
  const clothing=/^(?:(?:body|jump|cat|wet|swim|track|pant|flight|space|diving|fullbody)?suits?|dress|pants|trousers|leggings|shirt|jacket|sleeves?|bodice)$/i
  const hardware=/^(?:buttons?|pins?|buckles?|badges?|clasps?|clips?|brooch|zippers?|snaps?|studs?|cufflinks?|hardware|helmet|belt|shoes?|boots?|watch|case)$/i
  const words=label=>label.replace(/([a-z])([A-Z])/g,'$1 $2').split(/[^a-z]+/i)
  const name=words(item.name)
  if(name.some(w=>hardware.test(w)))return
  const garment=tokens=>tokens.some(w=>clothing.test(w))&&!tokens.some(w=>hardware.test(w))
  if(garment(name)||item.geometry.parts.some(part=>garment(words(part.region))))
    throw new RigidClothingError('Import clothing as projectGarment in the spread-arm fitting pose. Reserve projectProp for rigid objects.')
}

function joint(body,name){
  const id=body.jointNames.indexOf(name)
  if(id<0)throw Error('This wearer is missing the '+name+' joint.')
  return id
}

function shoeFit(body,frame,sign,{ease,scale,length}){
  const point=key=>new Vector3().fromArray(frame.joints,3*joint(body,key+(sign===1?'_l':'_r')))
  const ankle=point('foot'),forward=point('ball').sub(ankle)
  forward.y=0
  if(forward.length()<.001)throw Error('The foot has no usable heading.')
  forward.normalize()
  const outside=new Vector3(forward.z,0,-forward.x).multiplyScalar(sign)
  const bodyScale=(frame.stature||169)/169
  let floor=ankle.y,toe=0,heel=0,left=0,right=0
  const p=new Vector3()
  for(let i=0;i<frame.positions.length;i+=3){
    p.fromArray(frame.positions,i)
    if(p.x*sign<=0||p.y>ankle.y+.015*bodyScale)continue
    floor=Math.min(floor,p.y)
    p.sub(ankle)
    const x=p.dot(outside),z=p.dot(forward)
    left=Math.min(left,x);right=Math.max(right,x)
    toe=Math.max(toe,z);heel=Math.max(heel,-z)
  }
  const mm=scale/100000
  const width=Math.max(.5*bodyScale,(right-left)/.091)*mm*(1+ease*.01)
  const height=Math.max(.5*bodyScale,(ankle.y-floor)/.077)*mm
  const front=Math.max(.5*bodyScale,toe/.176)*mm*length*.01
  const rear=Math.max(.5*bodyScale,heel/.045)*mm*length*.01
  return (out,x,y,z)=>out.set(ankle.x,floor+y*height,ankle.z)
    .addScaledVector(forward,z*(z<0?rear:front)).addScaledVector(outside,x*width)
}

function objectFit(body,frame,anchor,{turn,scale}){
  const centre=new Vector3().fromArray(frame.joints,3*joint(body,anchor))
  const angle=turn*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle)
  const mm=scale/100000*(frame.stature||169)/169
  return (out,x,y,z)=>out.set(c*x+s*z,y,c*z-s*x).multiplyScalar(mm).add(centre)
}

export function cutProjectGeometry(builder,body,frame,item){
  const {geometry,regions:{whole:{fit}}}=item
  const shoes=item.type==='projectShoes',p=new Vector3()
  const parts=meshParts(geometry)
  for(const sign of shoes?[1,-1]:[1]){
    // Authored in the wearer's spread-arm frame, in absolute millimetres.
    const fitPoint=item.type==='projectGarment'?(out,x,y,z)=>out.set(x,y,z).multiplyScalar(.001):
      shoes?shoeFit(body,frame,sign,fit):objectFit(body,frame,geometry.anchor,fit)
    for(const {positions,uv,indices,region} of parts){
      const offset=builder.regions.length
      for(let i=0;i<positions.length/3;i++){
        const x=positions[3*i],y=positions[3*i+1],z=positions[3*i+2]
        fitPoint(p,x,y,z)
        builder.vertex(region,p,(uv?.[2*i]??x)*.001,(uv?.[2*i+1]??y)*.001)
      }
      for(let i=0;i<indices.length;i+=3){
        const a=offset+indices[i],b=offset+indices[i+1],c=offset+indices[i+2]
        if(sign>0)builder.tri(a,b,c)
        else builder.tri(a,c,b)
      }
    }
  }
}

// Keep the sole, hardware and heel in the same joint frame even if the
// closest triangles on the body would give them different skin weights.
export function poseProjectGeometry(cut,ref,frame,body,positions,item){
  const names=item.type==='projectShoes'?['foot_l','foot_r']:[item.geometry.anchor]
  const n=positions.length/names.length,p=new Vector3()
  for(const [side,name] of names.entries()){
    const id=joint(body,name)
    const rotation=new Quaternion().fromArray(frame.rotations,id*4)
      .multiply(new Quaternion().fromArray(ref.rotations,id*4).invert())
    const start=new Vector3().fromArray(ref.joints,id*3)
    const end=new Vector3().fromArray(frame.joints,id*3)
    for(let i=side*n;i<(side+1)*n;i+=3){
      p.fromArray(cut.positions,i).sub(start).applyQuaternion(rotation).add(end).toArray(positions,i)
    }
  }
}
