// The body stores Petite's fitted bind in metres. Both the expression rig
// and the regional solver operate in local centimetres. One global frame
// places that same surface in the rig before the neck transition.
export function bindPetiteFace(head,body,count,{petiteFrame:frame,collar},gains){
  const size=3*count,joints=3*head.jointNames.length
  const {originMesh}=body,{attachments,fitAttachments,fitJoints}=head
  if(!Number.isSafeInteger(count)||count<1||size>originMesh.length||
     !Array.isArray(frame)||frame.length!==12||!frame.every(Number.isFinite)||
     'native' in head||'mean' in head||
     !(attachments instanceof Float32Array)||!(fitAttachments instanceof Float32Array)||
     !(fitJoints instanceof Float32Array)||fitJoints.length!==joints||
     attachments.length%3||fitAttachments.length%3||fitAttachments.length>attachments.length||
     size+attachments.length!==3*(head.skinOffsets.length-1))throw Error('Invalid Petite facial calibration')
  const [a,b,c,,d,e,f,,g,h,i]=frame
  if(!(a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g)>0))throw Error('Invalid Petite frame orientation')
  const native=new Float32Array(size+attachments.length)
  placeFace(native,originMesh,size,frame)
  alignCollar(native,count,gains,collar)
  native.set(attachments,size)
  const mean=new Float32Array(joints+size+fitAttachments.length)
  mean.set(fitJoints)
  mean.set(native.subarray(0,size),joints)
  mean.set(fitAttachments,joints+size)
  Object.assign(head,{native,mean})
}

export function placeFace(native,originMesh,size,frame){
  for(let i=0;i<size;i+=3){
    const x=100*originMesh[i],y=100*originMesh[i+1],z=100*originMesh[i+2]
    for(let c=0,k=0;c<3;c++,k+=4)
      native[i+c]=frame[k]*x+frame[k+1]*y+frame[k+2]*z+frame[k+3]
  }
}

// The lower neck in the fitted bind follows Petite's stature. Imported
// bodies expect the collar in skeleton space, including the nape above
// the shoulder mask. Fade to the unmodified face before the cheekbones.
export function collarPoint(surface,v,gains){
  const i=3*v,x=surface[i],y=surface[i+1],z=surface[i+2],gain=gains[v]
  const fade=Math.min(1,150-y,(9-z)*.5)
  if(gain===1&&fade<=0)return
  return {v,x,y,z,w:1.75*gain,fade:gain===1?fade*fade*(3-2*fade):1}
}

// Compactly supported C2 radial basis, with distances in centimetres.
export function influence(a,b){
  const r2=(a.x-b.x)**2+(a.y-b.y)**2+(a.z-b.z)**2+(a.w-b.w)**2
  if(r2>=100)return 0
  const r=Math.sqrt(r2)*.1
  return (1-r)**4*(1+4*r)
}

function alignCollar(surface,count,gains,collar){
  if(!Array.isArray(gains)||gains.length!==count||!gains.every(x=>Number.isFinite(x)&&x>=0&&x<=1)||
     !Array.isArray(collar)||collar.length>512)throw Error('Invalid collar calibration')
  const handles=collar.map(row=>{
    if(!Array.isArray(row)||row.length!==4||!row.every(Number.isFinite)||
       !Number.isInteger(row[0])||row[0]<0||row[0]>=count)throw Error('Invalid collar handle')
    const point=collarPoint(surface,row[0],gains)
    if(!point)throw Error('Collar handle outside neck')
    return {point,row}
  })
  for(let v=0;v<count;v++){
    const p=collarPoint(surface,v,gains)
    if(!p)continue
    let x=0,y=0,z=0
    for(const {point,row} of handles){
      const k=influence(p,point)
      x+=k*row[1];y+=k*row[2];z+=k*row[3]
    }
    surface[3*v]+=p.fade*x
    surface[3*v+1]+=p.fade*y
    surface[3*v+2]+=p.fade*z
  }
}
