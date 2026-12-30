// Three rigid attachment points on each jaw supply its moving coordinate
// system. Find them on the shared face binding, independent of crown shapes.
// The tongue and lining are fitted separately in the moving jaw frames.
import {Matrix4,Vector3} from 'three'
import {slidingContact} from './occlusion.js'
import {editedCrowns} from './dental-identity.js'
import {HEAD,TEETH} from './archive.js'

function basis(points,ids){
  const [a,b,c]=ids.map(i=>new Vector3().fromArray(points,3*i))
  const x=b.clone().sub(a),mid=a.lerp(b,.5),forward=c.clone().sub(mid)
  const width=x.length(),depth=forward.length()
  x.normalize()
  const y=forward.cross(x).normalize(),z=x.clone().cross(y)
  return {matrix:new Matrix4().makeBasis(x,y,z).setPosition(c),width,depth}
}
export function dentalFrames(db,base){
  const edited=editedCrowns(db,3*HEAD,TEETH)
  return ['Upper','Lower'].map((name,index)=>{
    const bone=db.jointNames.indexOf('FACIAL_C_Teeth'+name)
    const y=index?1.526:1.55
    const ids=db.dentalPins?.[index]??[[-.024,.079],[.024,.079],[0,.114]].map(([x,z])=>{
      let best=Infinity,id=-1
      for(let i=0;i<TEETH;i++){
        const j=db.skinOffsets[HEAD+i]
        if(edited.has(i)||db.skinIds[j]!==bone||db.skinWeights[j]<.9999)continue
        const distance=(base[3*i]-x)**2+(base[3*i+1]-y)**2+(base[3*i+2]-z)**2
        if(distance<best){best=distance;id=i}
      }
      if(id<0)throw Error('Missing rigid jaw attachment · '+name)
      return id
    })
    if(db.dentalPins&&ids.some(id=>{
      const j=db.skinOffsets[HEAD+id]
      return edited.has(id)||db.skinIds[j]!==bone||db.skinWeights[j]!==1
    }))throw Error('Invalid generated jaw attachment')
    const {matrix,width,depth}=basis(base,ids)
    const frame={ids,inverse:matrix.invert().elements,width,depth}
    if(db.jawSites){
      // Measure transverse and forward stretch in the slider axes. The
      // generated gum samples may sit at a small angle to these axes.
      frame.axes=basis(db.jawSites,index?[3,4,5]:[0,1,2]).matrix
        .setPosition(new Vector3().fromArray(base,3*ids[2])).elements
    }
    return frame
  })
}
export function jawMatrix(frame,points){
  const {matrix,width,depth}=basis(points,frame.ids)
  const x=width/frame.width,z=depth/frame.depth
  const scale=new Vector3(x,(x+z)*.5,z),inverse=new Matrix4().fromArray(frame.inverse)
  if(!frame.axes)return matrix.scale(scale).multiply(inverse)
  const axes=new Matrix4().fromArray(frame.axes)
  return matrix.multiply(inverse).multiply(axes).scale(scale).multiply(axes.invert())
}

// Encode rotation, width and depth separately on a different triangle.
// Applying a nonuniform stretch directly would also tilt its measured axes.
export function transferJawPins(source,points,rest,out){
  const [a,b,c]=source.ids.map(id=>new Vector3().fromArray(rest,3*id))
  const half=b.sub(a).multiplyScalar(.5),back=a.add(half).sub(c)
  const {matrix,width,depth}=basis(points,source.ids)
  const rotation=matrix.multiply(new Matrix4().fromArray(source.inverse)).setPosition(0,0,0)
  half.applyMatrix4(rotation).multiplyScalar(width/source.width)
  back.applyMatrix4(rotation).multiplyScalar(depth/source.depth)
  c.applyMatrix4(jawMatrix(source,points)).toArray(out,3*source.ids[2])
  c.add(back).sub(half).toArray(out,3*source.ids[0])
  c.addScaledVector(half,2).toArray(out,3*source.ids[1])
}

// The normal opening arc moves back and away from the opposing row. A
// forward or lateral excursion can climb onto an opposing cusp. Apply
// clearance in upper-jaw space, preserving the posed lower arch as a unit.
export function posedJaws(head,points,shape){
  const jaws=head.layout.jaws.map(f=>jawMatrix(f,points))
  const [upper,lower]=jaws
  const relative=upper.clone().invert().multiply(lower)
  const rest=new Matrix4()
  if(head.dentition?.closedFrame)rest.fromArray(head.dentition.closedFrame)
  const edge=new Vector3(0,1.536,.111)
  const motion=edge.clone().applyMatrix4(relative).sub(edge.applyMatrix4(rest))
  const opening=Math.max(0,-motion.y)
  const tilt=Math.abs(relative.elements[1]-rest.elements[1])
  if(motion.y<=.00001&&motion.z<=.00001&&Math.abs(motion.x)<=.00002+.024*opening&&tilt<=.0001+opening)return jaws
  const drop=slidingContact(shape,relative)
  for(let k=0;k<3;k++)lower.elements[12+k]-=upper.elements[4+k]*drop
  return jaws
}
