// A measurement stand for offline photographs of sewn products.
// Deliberately independent of character packages, face models and the editor.
// No imported data, UVs, materials, weights or skin are needed or produced.
// Use exactly the frame returned here as the reference to cutPanels.
//
// Dimensions below are an original small adult dressmaker's block in mm,
// y up, front towards +z. The fitting waist is y=0 until final conversion.
const {PI,cos,sin,abs,exp}=Math
const waist=1070, crown=603, head=442, shoulder=173
const cm=(waist+crown)/10
const mix=(a,b,t)=>a+t*(b-a)
const bell=x=>exp(-x*x)
const world=(x,y,z)=>[x*.001,(y+waist)*.001,z*.001]

// Densify a sequence of measuring stations without ringing near sharp changes.
function courses(data,spacing){
  const out=[]
  for(let k=0;k<data.length-1;k++){
    const a=data[k],b=data[k+1],prev=data[k-1]||a,next=data[k+2]||b
    const n=Math.ceil((b[0]-a[0])/spacing)
    for(let j=0;j<n;j++){
      const t=j/n
      const row=a.map((v,i)=>{
        if(!i)return mix(v,b[i],t)
        const t0=(b[i]-prev[i])*(b[0]-a[0])/(b[0]-prev[0])
        const t1=(next[i]-v)*(b[0]-a[0])/(next[0]-a[0])
        const v0=(v-prev[i])*(b[i]-v)<=0?0:t0
        const v1=(next[i]-b[i])*(b[i]-v)<=0?0:t1
        return mix(v,b[i],t*t*(3-2*t))+t*(1-t)*((1-t)*v0-t*v1)
      })
      out.push(row)
    }
  }
  return [...out,data.at(-1)]
}

// A broad oval with a little more room around the front quarters.
function depth(s,c,front,back,power=2.5){
  const mid=(front+back)*.5
  const radius=Math.sqrt(Math.max(0,1-abs(s)**power))
  return mid+(c>=0?1:-1)*radius*(front-mid)
}

export function dressForm(){
  const vertices=[],faces=[]
  function point(x,y,z){
    const id=vertices.length/3
    vertices.push(...world(x,y,z))
    return id
  }
  const loop=(n,f)=>Array.from({length:n},(_,i)=>f(i*2*PI/n,i))
  // Crown, hat band and spectacle supports. These points have no faces.
  point(0,crown,0)
  loop(96,a=>point(78*sin(a),head+84,98*cos(a)-4))
  function side(sign){
    return {cheek:point(sign*68,head+47,14),eyeOuter:point(sign*31,head+35,84),
      cheekbone:point(sign*66.5,head+28,44),earTop:point(sign*76,head+45,-8),hinge:point(sign*72,head+42,9)}
  }
  const landmarks={forehead:point(0,head+55,86),chin:point(0,head+24,86),noseBridge:point(0,head+34,98),
    left:side(1),right:side(-1)}
  const headRanges=[[0,vertices.length/3]]

  function join(lo,hi,reverse=false){
    if(reverse)return join(hi,lo)
    for(let i=0;i<lo.length;i++){
      const j=(i+1)%lo.length
      const a=lo[i],b=lo[j],c=hi[j],d=hi[i]
      if(a!==b&&a!==c&&b!==c)faces.push(a,b,c)
      if(a!==c&&a!==d&&c!==d)faces.push(a,c,d)
    }
  }
  function cap(row,center,reverse=false){
    for(let i=0;i<row.length;i++){
      const a=row[i],b=row[(i+1)%row.length]
      if(reverse)faces.push(center,b,a)
      else faces.push(center,a,b)
    }
  }

  // Waist, ribcage, shoulder slope and neck. The chest is supported by
  // two soft convex pads with a shallow bridge on the center grainline.
  // Each station is height, half-width, front, back.
  const trunk=[
    [-100,143,123,-68],[-70,134,124,-54],[-47,125,127,-43],
    [-19,116,129,-39],[0,114,130,-39],[39,118,130,-45],
    [74,124,131,-53],[103,133,136,-64],[142,142,144,-75],
    [170,150,141,-80],[203,153,126,-82],[235,165,110,-81],
    [257,175,99,-75],[271,177,91,-70],[286,166,83,-66],
    [296,131,78,-62],[303,101,73,-58],[314,74,66,-54],
    [325,59,58,-49],[336,53,54,-45],[356,48,50,-43],
    [382,46,50,-42],[414,49,55,-44],[430,49,56,-45]
  ]
  let trunkRow,base,ruler
  const half=48
  for(const [h,w,f,b] of courses(trunk,9)){
    const row=loop(half*2,a=>{
      const s=sin(a),c=cos(a),x=w*s
      const rise=25*bell((h-142)/45)*bell((abs(x)-63)/49)
      const z=depth(s,c,f,b,c>=0?2.51:2.36)+rise*Math.max(0,c)
      return point(x,h,z)
    })
    if(!base)base=row
    if(trunkRow)join(trunkRow,row)
    if(h===0)ruler=row
    trunkRow=row
  }
  cap(trunkRow,point(0,431,5))
  // Transition between one hip section and two pant legs. The front and
  // back edges share their vertices up to, and including, the fork.
  const pelvis=[
    [-266,167,113,-96,1],[-252,169,115,-103,.88],
    [-230,170,116,-107,.49],[-202,170,115,-108,.2],
    [-177,166,115,-104,.07],[-144,157,117,-89,.02],
    [-118,149,120,-76,0],[-100,143,123,-68,0]
  ]
  const legRows={}
  let upper=base
  for(const [h,w,f,b,t] of courses(pelvis,9).slice(0,-1).reverse()){
    const row=[]
    for(let i=0;i<half*2;i++){
      if(i===half&&h===-266){row.push(row[0]);continue}
      const a=PI*i/half,side=i>half?-1:1
      const s=sin(a),c=cos(a)
      const x=mix(w*s,side*w*s*s,t)
      const z0=depth(s,c,f,b,2.7)
      const z1=mix(b,f,.5+.5*sin(2*a)*side)
      row.push(point(x,h,mix(z0,z1,t)))
    }
    join(row,upper)
    upper=row
  }
  legRows[1]=upper.slice(0,half)
  legRows[-1]=upper.slice(half)

  // Independent lasts. Nominal sole length 222 mm, including the 45 mm
  // heel allowance. The ball of each last turns gently outwards.
  // Last coordinates are floor height, half width, toe, heel and lateral bias.
  const last=[
    [0,33,150,-33,3],[5,41,165,-41,4],[15,45,176,-45,5],
    [24,45,175,-44,5],[36,42,156,-41,4],[45,37,125,-40,3],
    [55,34,87,-38,2],[66,31,56,-35,1],[77,29,38,-33,0]
  ]
  // Leg stations are relative height, axis, half width, front and back.
  const leg=[
    [77-waist,88,29,38,-33],[-947,88,28,35,-34],
    [-905,89,30,38,-40],[-839,89,35,42,-53],[-775,89,45,47,-65],
    [-719,89,52,59,-68],[-672,88,49,64,-55],[-617,87,49,75,-41],
    [-580,86,52,77,-47],[-505,86,60,83,-55],[-417,86,67,97,-62],
    [-341,86,75,106,-71],[-293,85,80,110,-86],[-266,83.5,83.5,113,-96]
  ]
  const yaw=.047
  for(const side of [1,-1]){
    let below
    for(const [height,width,tip,heel,bias] of courses(last,7)){
      const row=loop(half,a=>{
        const x=bias+width*sin(a)
        const z=mix(heel,tip,.5+.5*cos(a))
        return point(side*(88+cos(yaw)*x+sin(yaw)*z),height-waist,cos(yaw)*z-sin(yaw)*x)
      })
      if(below)join(below,row,side<0)
      else cap(row,point(side*90,-waist,52),side>0)
      below=row
    }
    // Rotate the seam of each leg to the inside as it reaches the fork.
    // A right-hand leg finishes with its ring ordered back to front.
    for(const [h,axis,width,front,back] of courses(leg,15).slice(1)){
      const row=h===-266?
        Array.from({length:half},(_,i)=>legRows[side][(side*(half/4+i)+2*half)%half]):
        loop(half,a=>point(side*(axis+width*sin(a)),h,mix(back,front,.5+.5*cos(a))))
      join(below,row,side<0)
      below=row
    }
  }

  // The cut algorithms expect an arm-spread reference. The hanging pose
  // is a post-fit transform. Stations run laterally from the deltoid to
  // the wrist, with a small elbow bend along the depth axis.
  const arm=[
    [116,243,4,35,30],[147,242,3,53,49],[173,242,1,58,52],
    [201,241,0,56,49],[235,239,-1,49,43],[277,238,-2,43,39],
    [329,236,-3,40,37],[401,234,-6,36,34],[453,234,-8,34,32],
    [481,235,-5,37,35],[510,235,-1,38,34],
    [556,237,4,32,30],[607,239,9,26,26],[670,241,14,20,25],
    [688,241,16,20,26],[717,241,19,17,32],[742,240,22,13,30]
  ]
  // First coordinate of the arms, for callers that turn them.
  const armStart=vertices.length
  for(const sign of [1,-1]){
    let prev
    for(const [x,h,z,ry,rz] of courses(arm,12)){
      const row=loop(40,a=>point(sign*x,h-ry*sin(a),z+rz*cos(a)))
      if(prev)join(prev,row,sign<0)
      else cap(row,point(sign*115,h,z),sign>0)
      prev=row
    }
    cap(prev,point(sign*748,240,22),sign<0)
  }

  const jointNames=[],joints=[],rotations=[]
  function joint(name,x,h,z){
    jointNames.push(name)
    joints.push(...world(x,h,z))
    rotations.push(0,0,0,1)
  }
  joint('root',0,-waist,0)
  joint('pelvis',0,-169,3)
  joint('spine_01',0,-109,2)
  joint('spine_02',0,-66,0)
  joint('spine_03',0,-27,-1)
  joint('spine_04',0,78,-2)
  joint('spine_05',0,198,-4)
  joint('neck_01',0,329,4)
  joint('neck_02',0,382,4)
  joint('head',0,head,0)
  for(const sign of [1,-1]){
    const pin=(name,x,y,z)=>joint(name+(sign===1?'_l':'_r'),sign*x,y,z)
    pin('clavicle',24,244,0)
    pin('upperarm',shoulder,242,1)
    pin('lowerarm',453,234,-8)
    pin('hand',670,241,14)
    pin('thigh',86,-186,5)
    pin('calf',87,-617,16)
    pin('calf_twist_01',88,-807,0)
    pin('foot',88,77-waist,0)
    pin('ball',88+121*sin(yaw),25-waist,121*cos(yaw))
  }
  const positions=Float32Array.from(vertices),triangles=Uint32Array.from(faces)
  const samples=ruler.map((id,i)=>[id,ruler[(i+1)%ruler.length],id,.5,.5,0])
  const circumference=ruler.reduce((sum,id,i)=>{
    const next=ruler[(i+1)%ruler.length]
    return sum+Math.hypot(positions[3*id]-positions[3*next],positions[3*id+2]-positions[3*next+2])
  },0)
  const tapes={waist:{samples,cm:circumference*100}}
  const frame={positions,joints:Float32Array.from(joints),rotations:Float32Array.from(rotations),stature:cm,tapes}
  const body={jointNames,triangles,landmarks,headRanges}
  return {body,frame,armStart}
}
