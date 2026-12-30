// The portrait renderer expects detached parts in the local face frame.
// Fit the neutral identity to the final body before adding expressions.
import {Matrix4,Vector3} from 'three'
import {headLandmarks} from '../epic/head-landmarks.js'
import {headFrame} from './projection.js'
import {HEAD,JOINTS,LEFT,RIGHT,LIDS} from './archive.js'

const pivot=points=>new Vector3().fromArray(points,3*headLandmarks.left.cheek).lerp(new Vector3().fromArray(points,3*headLandmarks.right.cheek),.5)
const basis=points=>headFrame(points,headLandmarks).setPosition(pivot(points))
const origin=JOINTS*3
// The expression solver writes local template displacements. The eyes
// and teeth are rendered in a frame that follows the *moving* landmarks.
// Transport the reference attachment and the change in separate bases.
export function previewAttachments(rest,head,positions,first,vertices){
  const back=basis(head.anchor).multiply(basis(positions).invert())
  const seat=back.clone().multiply(new Matrix4().fromArray(rest.attachmentTransform)).elements
  const move=back.multiply(new Matrix4().fromArray(rest.headProjection)).elements
  for(const [key,offset] of [['teeth',HEAD],['eyeLeft',LEFT],['eyeRight',RIGHT]]){
    const out=head[key],src=rest.head[key]
    for(let i=0,j=3*offset;i<out.length;i+=3,j+=3){
      const x=vertices[j]-first[j],y=vertices[j+1]-first[j+1],z=vertices[j+2]-first[j+2]
      for(let c=0;c<3;c++){
        out[i+c]=seat[c]*src[i]+seat[c+4]*src[i+1]+seat[c+8]*src[i+2]+seat[c+12]
          +move[c]*x+move[c+4]*y+move[c+8]*z
      }
    }
  }
}
function project(out,k,index,delta,{joined,reference},base){
  const x=delta[k]-reference[index],y=delta[k+1]-reference[index+1],z=delta[k+2]-reference[index+2]
  for(let c=0;c<3;c++)out[k+c]=joined.vertices[index+c]+joined.bodyScale*(base[c]*x+base[c+4]*y+base[c+8]*z)
}

export function createWeld(db,coupler,anchor,toAnchor){
  const inverse=new Matrix4().set(...db.fit,0,0,0,1).invert().elements
  let lastRest,lastHead,result,geometry
  return function weld(rest,head,{projected}){
    if(rest===lastRest&&head===lastHead)return result
    if(geometry?.positions!==rest.positions||geometry?.joints!==rest.joints||geometry?.projected!==projected){
      const joined=coupler.evaluate(rest.joints,rest.positions,projected)
      // Subtract this local reference before adding expression and sculpt
      // displacements so the fitted identity is never applied twice.
      const source=db.native.slice()
      for(let i=0;i<3*LIDS;i++)source[i]+=projected[origin+i]
      geometry={projected,positions:rest.positions,joints:rest.joints,joined,reference:toAnchor(anchor,db,source)}
    }
    const positions=rest.positions.slice()
    const k=geometry.joined.bodyScale
    for(let i=0;i<3*HEAD;i+=3)project(positions,i,i,head.anchor,geometry,inverse)
    const world=basis(positions).multiply(basis(head.anchor).invert())
    const back=world.clone().invert()
    function part(start,src){
      const dst=new Float32Array(src.length),offset=start*3,p=new Vector3()
      for(let i=0;i<dst.length;i+=3){
        project(dst,i,i+offset,src,geometry,inverse)
        p.fromArray(dst,i).applyMatrix4(back).toArray(dst,i)
      }
      return dst
    }
    const out={...head,teeth:part(HEAD,head.teeth),eyeLeft:part(LEFT,head.eyeLeft),eyeRight:part(RIGHT,head.eyeRight),
      coupled:true,bodyScale:k}
    // Use the same linear map as project() for expressions and rig export.
    // The landmark transform is only for seating detached components.
    const headProjection=new Matrix4().fromArray(inverse).setPosition(0,0,0).scale(new Vector3(k,k,k)).elements
    lastRest=rest;lastHead=head
    result={...rest,head:out,positions,headProjection,attachmentTransform:world.elements}
    return result
  }
}
