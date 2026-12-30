import {Quaternion,Vector3} from 'three'
import {smooth} from '../math/mesh.js'

function hasBed(body,kind,side,id){
  return body?.nailBeds?.[kind]?.some(b=>
    (!side||side==='both'||b.side===side)&&(!id||b.id===id)&&body.jointNames.includes(b.jointName))
}

export function nailControlAvailable(body,side,control){
  const digit=control.id.match(/^(.+)Nail/)?.[1]
  if(!digit&&!control.plate&&!control.fingerPlate)return true
  return !!hasBed(body,control.area==='Hands'?'fingers':'toes',side,digit)
}

export function nailSupport(body,kind,side){
  if(!body)return {status:'requires-package',reason:'Install the character package in Settings → Integrations → Packages.'}
  if(!hasBed(body,kind,side))return {status:'unsupported',reason:kind==='fingers'?'This character has no fingernail beds.':'This character has no toenail beds.'}
  return {status:'available',reason:'The character supplies nail beds.'}
}

export function createNailMask(data){
  const {anchor,jointNames,jointBase,jointRotation,offsets,jointIds,nailBeds}=data
  const mask=new Float32Array(anchor.length/3)
  const v=new Vector3()
  for(const kind of ['fingers','toes']){
    for(const {side,jointName,bed} of nailBeds?.[kind]??[]){
      const joint=jointNames.indexOf(jointName)
      if(joint<0)continue
      const [start,end,center,radius,z0,z1]=bed
      const sign=side==='left'?1:-1
      const origin=new Vector3().fromArray(jointBase,3*joint).multiplyScalar(.01)
      const inv=new Quaternion().fromArray(jointRotation,4*joint).conjugate()
      for(let i=0,k=0;i<mask.length;i++,k+=3){
        if(jointIds[offsets[i]]!==joint)continue
        v.fromArray(anchor,k).sub(origin).applyQuaternion(inv).multiplyScalar(sign*1000)
        const t=(v.x-start)/(end-start)
        if(t<-.12||t>1.12)continue
        const normal=kind==='toes'?v.y:-v.y,crest=z0+t*(z1-z0)
        const across=(v.z-center)/radius
        const shape=Math.abs(2*t-1)**(t<.5?2.45:4.6)+Math.abs(across)**3.25
        const dorsal=smooth(-.76*radius,-.28*radius,normal-crest)
        mask[i]=smooth(1.65,.48,shape)*dorsal
      }
    }
  }
  return mask
}
