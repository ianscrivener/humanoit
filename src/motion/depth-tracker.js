import {Euler,Matrix4} from 'three'
import {clamp} from '../math/mesh.js'
import {depthActions} from './depth-sequence.js'

// All registration distances are in millimetres. Ignore unknown samples
// and discontinuities rather than treating a sensor hole as an open lip.
function depthReader({width,height,mmPerUnit}){
  return (image,u,v)=>{
    if(!(u>=0&&v>=0&&u<width-1&&v<height-1))return NaN
    const x=Math.floor(u),y=Math.floor(v),k=x+y*width
    const a=image[k],b=image[k+1],c=image[k+width],d=image[k+width+1]
    const far=Math.max(a,b,c,d),near=Math.min(a,b,c,d)
    if(!near||far===65535||(far-near)*mmPerUnit>25)return NaN
    const t=u-x,s=v-y
    return ((a+(b-a)*t)*(1-s)+(c+(d-c)*t)*s)*mmPerUnit
  }
}

// Solve the damped six-axis rigid update, with rotations scaled by eye span.
function step(A,b){
  for(let i=0;i<6;i++){
    A[i*6+i]+=1
    for(let j=i+1;j<6;j++){
      const f=A[j*6+i]/A[i*6+i]
      for(let k=i+1;k<6;k++)A[j*6+k]-=f*A[i*6+k]
      b[j]-=b[i]*f
    }
  }
  for(let i=5;i>=0;i--){
    for(let j=i+1;j<6;j++)b[i]-=A[i*6+j]*b[j]
    b[i]/=A[i*6+i]
  }
}

function reference(camera,image,anchors,depth){
  const {width,height,fx,fy,cx,cy}=camera
  if(!image||!Array.isArray(anchors)||anchors.length!==3||
     !anchors.every(a=>Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)&&a[0]>=0&&a[0]<width&&a[1]>=0&&a[1]<height))
    throw Error('Mark both eye centers and the center of the closed lips on a neutral frame.')
  const [[u0,v0],[u1,v1],[mouthU,mouthV]]=anchors
  const u=(u0+u1)/2,v=(v0+v1)/2,span=u1-u0
  const centre=[]
  for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){
    const value=depth(image,u+x,v+y)
    if(Number.isFinite(value))centre.push(value)
  }
  const z=centre.sort((a,b)=>a-b)[centre.length>>1],scale=z*span/fx
  if(!(span>=16&&Math.abs(v0-v1)<span*.3&&z>100&&z<4000&&scale>=30&&scale<=110&&
    mouthV-v>.45*span*fy/fx&&mouthV-v<1.9*span*fy/fx&&Math.abs(mouthU-u)<span*.4))
    throw Error('Choose a level frontal face with visible nose and eyes. Mark the image left eye first and check depth units.')
  const pivot=[(u-cx)*z/fx,(v-cy)*z/fy,z]
  const stable=[],moving=[],grid=new Int32Array(73*94).fill(-1)
  const du=Math.max(1,span/35),dv=Math.max(1,span*fy/fx/35)
  for(let j=-25;j<=66;j++)for(let i=-35;i<=35;i++){
    const x=u+i*du,y=v+j*dv
    if(x<du||y<dv||x>=width-du-1||y>=height-dv-1)continue
    const d=depth(image,x,y)
    if(!(Math.abs(d-z)<scale*1.35))continue
    const X=(x-u)/span,Y=(y-v-(x-u)*(v1-v0)/span)*fx/(fy*span)
    const mx=(x-mouthU)/span,my=(y-mouthV)*fx/(fy*span)
    const point={x:(x-cx)*d/fx-pivot[0],y:(y-cy)*d/fy-pivot[1],z:d-z}
    const ocular=Math.abs(Math.abs(X)-.5)<.28
    const eye=ocular&&Math.abs(Y)<.17,brow=ocular&&Y<=-.17&&Y>-.49
    const mouth=Math.abs(mx)<.59&&my>-.21&&my<.68
    if(eye||brow||mouth){
      const cell=(j+26)*73+i+36
      grid[cell]=moving.length
      moving.push({...point,cell,eye,brow,mouth,seal:mouth&&Math.abs(mx)<.36&&Math.abs(my)<.18,
        corner:mouth&&Math.abs(mx)>.13&&my<.29,
        side:(mouth?mx:X)>0?'Left':'Right'})
    }else if((i+j)%2===0&&Math.abs(X)<.88&&Y<.59){
      const dx=(depth(image,x+du,y)-depth(image,x-du,y))/(2*du)
      const dy=(depth(image,x,y+dv)-depth(image,x,y-dv))/(2*dv)
      const a=dx*fx/d,b=dy*fy/d,c=-1-dx*(x-cx)/d-dy*(y-cy)/d
      if(!(Math.hypot(a,b)<2))continue
      const {x:px,y:py,z:pz}=point
      point.jacobian=[a,b,c,(py*c-pz*b)/scale,(pz*a-px*c)/scale,(px*b-py*a)/scale]
      stable.push(point)
    }
  }
  if(stable.length<60||moving.length<50)throw Error('Too little valid facial depth. Choose a closer neutral frame.')
  // Smooth over a small surface neighbourhood, never across sensor gaps.
  // Single-pixel depth noise in the neutral also occurs in every template.
  for(const p of moving){
    p.neighbours=[]
    for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){
      const k=grid[p.cell+y*73+x]
      if(k>=0&&Math.abs(moving[k].z-p.z)<8)p.neighbours.push(k)
    }
  }
  return {stable,moving,pivot,scale}
}

export function depthTracker(camera,{anchors=camera.anchors,calibration=camera.calibration}={}){
  const {read,fx,fy,cx,cy,count}=camera
  const {neutral=0}=calibration??{}
  const valid=i=>Number.isInteger(i)&&i>=0&&i<count
  if(!valid(neutral))throw Error('Choose a neutral frame from this sequence.')
  const depth=depthReader(camera)
  const {stable,moving,pivot,scale}=reference(camera,read(neutral),anchors,depth)
  const transform=new Matrix4(),rotation=new Euler()
  function residual(point,image){
    const {x,y,z}=point,m=transform.elements
    const X=m[0]*x+m[4]*y+m[8]*z+m[12]+pivot[0]
    const Y=m[1]*x+m[5]*y+m[9]*z+m[13]+pivot[1]
    const Z=m[2]*x+m[6]*y+m[10]*z+m[14]+pivot[2]
    return depth(image,cx+fx*X/Z,cy+fy*Y/Z)-Z
  }
  // Project the neutral nose, temples and forehead into each depth map.
  // Reweight outliers and leave the eye, brow and mouth samples out of the
  // rigid solve so their local motion survives registration.
  const A=new Float64Array(36),b=new Float64Array(6)
  const pose=new Float64Array(6)
  function register(image){
    if(!image)return false
    for(let pass=0;pass<=8;pass++){
      transform.makeRotationFromEuler(rotation.set(pose[3]/scale,pose[4]/scale,pose[5]/scale))
      transform.setPosition(pose[0],pose[1],pose[2])
      let good=0
      A.fill(0);b.fill(0)
      for(const point of stable){
        const r=residual(point,image)
        if(!(Math.abs(r)<45))continue
        if(Math.abs(r)<3)good++
        const w=1/(1+(r/4)**2),j=point.jacobian
        for(let i=0;i<6;i++){
          const q=w*j[i]
          b[i]-=q*r
          for(let k=0;k<6;k++)A[i*6+k]+=q*j[k]
        }
      }
      if(pass===8)return good>=stable.length*.65
      step(A,b)
      if(Math.hypot(...b)<.02)return good>=stable.length*.65
      for(let i=0;i<6;i++)pose[i]+=b[i]
    }
  }

  const raw=new Float32Array(moving.length),errors=new Float32Array(moving.length)
  function measure(image){
    for(let k=0;k<moving.length;k++){
      const r=residual(moving[k],image)
      raw[k]=Math.abs(r)<35?r:NaN
    }
    for(let k=0;k<moving.length;k++){
      const {neighbours}=moving[k]
      let sum=0,n=0
      for(const j of neighbours)if(Number.isFinite(raw[j])){sum+=raw[j];n++}
      errors[k]=n>=neighbours.length*.5?sum/n:NaN
    }
  }

  // Learn signed surface displacement on this performer's own reference
  // frames. Left/right templates from a bilateral action can fire separately.
  const shapes=[]
  const regions=[
    ['blink','eye','eyeBlink'],['browRaise','brow','browOuterUp'],['smile','corner','mouthSmile'],
    ['jawOpen','mouth'],['mouthClose','seal']
  ]
  for(const [action,region,bilateral] of regions){
    const label=depthActions[action],index=calibration?.[action]
    if(index==null)continue
    if(!valid(index)||index===neutral)throw Error('Choose a separate '+label+' frame.')
    const image=read(index)
    pose.fill(0)
    if(!register(image))throw Error('Cannot align '+label+'. Choose a frame closer to neutral head position.')
    measure(image)
    for(const side of bilateral?['Left','Right']:['']){
      const name=bilateral?bilateral+side:action
      let energy=0,seen=0
      const delta=Float32Array.from(moving,(p,k)=>{
        if(!p[region]||side&&p.side!==side)return 0
        const r=errors[k]
        if(!Number.isFinite(r))return 0
        seen++
        energy+=r*r
        return r
      })
      if(seen<8||energy<seen*.16)throw Error(label+' has too little depth change. Check the selected pose and landmarks.')
      shapes.push({name,delta,energy})
    }
  }
  if(!shapes.length)throw Error('Choose at least one expression frame to calibrate.')
  pose.fill(0)
  function sample(i){
    const image=read(i)
    if(!register(image)){pose.fill(0);return null}
    measure(image)
    // Nonnegative coordinate descent separates overlapping jaw and smile.
    const scores={}
    for(let pass=0;pass<5;pass++)for(const {name,delta,energy} of shapes){
      let norm=0,dot=0
      for(let k=0;k<delta.length;k++)if(delta[k]&&Number.isFinite(errors[k])){
        norm+=delta[k]*delta[k]
        dot+=delta[k]*errors[k]
      }
      if(norm<energy*.55)return null
      const before=scores[name]??0
      const after=scores[name]=clamp(before+dot/norm,0,1)
      if(after!==before)for(let k=0;k<delta.length;k++)errors[k]-=(after-before)*delta[k]
    }
    // Remove small neutral offsets and reach the calibrated closed pose
    // even if a repeated blink is a few percent noisier than the example.
    for(const name in scores)scores[name]=clamp((scores[name]-.05)/.9,0,1)
    return {depthScores:scores}
  }
  return {sample}
}
