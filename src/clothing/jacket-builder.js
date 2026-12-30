import {waistHeight} from './pattern-fit.js'

// Author seams with independent vertices so sharp turns retain a crease.
// Groups map directly onto the editor's named regions and material slots.
export function jacketBuilder(frame){
  const positions=[],uv=[],regions=[],faces=new Map()
  function regionFaces(index){
    const key=regions[index]
    let list=faces.get(key)
    if(!list){
      list=[]
      faces.set(key,list)
    }
    return list
  }
  return {
    waist:frame.tapes?.waist?.samples?.length?waistHeight(frame):undefined,
    scale:(frame.stature||170)/170,positions,uv,regions,
    vertex(region,xyz,u=0,v=0){
      const i=positions.length/3
      if(xyz.isVector3)xyz.toArray(positions,3*i)
      else positions.push(xyz[0],xyz[1],xyz[2])
      uv.push(u,v)
      regions.push(region)
      return i
    },
    tri(a,b,c){regionFaces(a).push(a,b,c)},
    quad(a,b,c,d){regionFaces(a).push(a,b,c,a,c,d)},
    finish(){
      const groups=[]
      let size=0
      for(const [name,data] of faces){
        groups.push({name,start:size,count:data.length})
        size+=data.length
      }
      const indices=new Uint32Array(size)
      for(const {name,start} of groups)indices.set(faces.get(name),start)
      if(!positions.every(Number.isFinite)||!uv.every(Number.isFinite))throw Error('A tailored panel has invalid coordinates.')
      return {positions:new Float32Array(positions),uv:new Float32Array(uv),indices,regions,groups}
    }
  }
}

// Height of the deltoid crown in the fitting pose. Use a narrow band around
// the pivot so a longer arm or a higher neck doesn't add a shoulder pad.
export function shoulderHeight(body,frame,waist,mm){
  const p=frame.positions
  let total=0
  for(const side of ['l','r']){
    const j=body.jointNames.indexOf('upperarm_'+side)*3
    const x=frame.joints[j],y=frame.joints[j+1],z=frame.joints[j+2]
    let high=y
    for(let i=0;i<p.length;i+=3){
      if(Math.abs(p[i]-x)<12*mm&&Math.abs(p[i+2]-z)<36*mm&&p[i+1]<y+100*mm)
        high=Math.max(high,p[i+1])
    }
    total+=high===y?y+70*mm:high
  }
  return (.5*total-waist)/mm
}
