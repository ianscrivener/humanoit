import * as T from 'three'
import {calfAnatomy} from '../dynamics/calf-anatomy.js'
import {lowerLegMaterials} from './lower-leg-material.js'

// One orthographic camera for both panels. Draw the reference outline
// from projected mesh edges (not from a scaled "after" model).
function silhouette(ctx,positions,triangles,project,w,h,space){
  const left=new Float32Array(h).fill(w),right=new Float32Array(h).fill(-1)
  const screen=new Map()
  let top=0
  function point(i){
    if(!screen.has(i)){
      const p=project(positions,i*3)
      screen.set(i,p)
      // Clip whole scan lines. Dropping individual edges across the
      // knee makes the dashed outline cross the interior of the limb.
      if(p[2]>space.length*.94)top=Math.max(top,Math.ceil(p[1]))
    }
    return screen.get(i)
  }
  for(let i=0;i<triangles.length;i+=3){
    for(let j=0;j<3;j++){
      let a=point(triangles[i+j]),b=point(triangles[i+(j+1)%3])
      if(a[1]>b[1])[a,b]=[b,a]
      if(a[1]===b[1])continue
      for(let y=Math.max(0,Math.ceil(a[1]));y<Math.min(h,b[1]);y++){
        const x=a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1])
        if(x<left[y])left[y]=x
        if(x>right[y])right[y]=x
      }
    }
  }
  ctx.save()
  ctx.translate(w,0)
  ctx.setLineDash([4,4])
  ctx.strokeStyle='#ffe4af'
  ctx.lineWidth=1.5
  ctx.shadowColor='#262013';ctx.shadowBlur=2
  for(const row of [left,right]){
    ctx.beginPath()
    for(let y=top;y<h;y++)if(right[y]>=left[y])ctx.lineTo(row[y],y)
    ctx.stroke()
  }
  ctx.restore()
}

function section(ctx,frame,triangles,width,height,after,outline,anatomy){
  const {space,probe}=frame
  const t=frame.section
  const scale=Math.min(width/.275,height/.24)
  const offset=-.044
  const v=new T.Vector3()
  const p=after?frame.positions:frame.before
  const xy=(x,z)=>[width*.5-(z-offset)*scale,height*.5+x*scale]
  const sectionY=t*space.length
  function edge(p,i){
    v.fromArray(p,3*i).sub(space.ankle)
    return [v.dot(space.out),v.dot(space.front),v.dot(space.up)-sectionY]
  }
  function trace(source,color,fill,indices=triangles){
    const points=new Map()
    function sample(i){
      if(!points.has(i))points.set(i,edge(source,i))
      return points.get(i)
    }
    const path=[]
    for(let i=0;i<indices.length;i+=3){
      for(let j=0;j<3;j++){
        const a=sample(indices[i+j]),b=sample(indices[i+(j+1)%3])
        if(a[2]>0||b[2]<=0)continue
        const f=a[2]/(a[2]-b[2])
        path.push([a[0]+f*(b[0]-a[0]),a[1]+f*(b[1]-a[1])])
      }
    }
    if(!path.length)return
    const mx=path.reduce((s,q)=>s+q[0],0)/path.length,mz=path.reduce((s,q)=>s+q[1],0)/path.length
    path.sort((a,b)=>Math.atan2(a[0]-mx,a[1]-mz)-Math.atan2(b[0]-mx,b[1]-mz))
    ctx.beginPath()
    for(const q of path)ctx.lineTo(...xy(...q))
    ctx.closePath()
    if(fill){ctx.fillStyle=fill;ctx.fill()}
    ctx.strokeStyle=color;ctx.lineWidth=indices===triangles?2:.9;ctx.stroke()
  }
  trace(p,'#f7ead8','#dca776')
  for(const part of anatomy){
    const fill=part.kind==='bone'?'#efe1c4':part.kind==='pad'?'#dca776':
      part.kind==='tendon'?'#94cdd9':part.layer==='medial'?'#cf6652':
      part.layer==='lateral'?'#bb564a':part.layer==='soleus'?'#a6413b':'#a45b4a'
    trace(part.positions,'#592823',fill,part.indices)
  }
  if(after&&outline){
    ctx.setLineDash([3,4]);trace(frame.before,'#fff1b2');ctx.setLineDash([])
  }
  if(probe){
    const [x,,z]=frame.tissue.contact.center
    ctx.beginPath();ctx.arc(...xy(x,z),probe.radius*scale,0,Math.PI*2)
    ctx.fillStyle='#48e3ce38';ctx.fill()
    ctx.strokeStyle='#69e4cc';ctx.lineWidth=1.7;ctx.stroke()
  }
}

export function calfView(canvas,guide,{body,rest,side},leg,onChange){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true,preserveDrawingBuffer:true})
  renderer.autoClear=false
  renderer.setClearColor(0,0)
  const scene=new T.Scene()
  const camera=new T.OrthographicCamera(-1,1,1,-1,.01,4)
  const cells=new Set(leg.map)
  const sign=side==='right'?-1:1
  for(let i=0;i<body.anchor.length;i+=3){
    if(body.anchor[i]*sign>0&&body.anchor[i+1]>.35&&body.anchor[i+1]<.62)cells.add(i/3)
  }
  const tri=[]
  for(let i=0;i<body.triangles.length;i+=3){
    const a=body.triangles[i],b=body.triangles[i+1],c=body.triangles[i+2]
    if(cells.has(a)&&cells.has(b)&&cells.has(c))tri.push(a,b,c)
  }
  const geometry=new T.BufferGeometry()
  const colors=new Float32Array(body.anchor.length)
  geometry.setIndex(tri)
  geometry.setAttribute('color',new T.BufferAttribute(colors,3))
  geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(colors.length),3))
  const skin=new T.Mesh(geometry,new T.MeshStandardMaterial({roughness:.61,side:T.DoubleSide,vertexColors:true}))
  skin.frustumCulled=false;scene.add(skin)
  const cap=new T.Plane()
  renderer.localClippingEnabled=true
  skin.material.clippingPlanes=[cap]
  let anatomy
  const materials=lowerLegMaterials()
  const group=new T.Group()
  scene.add(group)
  function internal(frame,after){
    if(!anatomy){
      anatomy=calfAnatomy(body,rest,side,leg)
      for(const part of anatomy.parts){
        const g=new T.BufferGeometry()
        g.setIndex(new T.BufferAttribute(part.indices,1))
        g.setAttribute('position',new T.BufferAttribute(part.positions,3))
        if(part.uv)g.setAttribute('uv',new T.BufferAttribute(part.uv,2))
        const m=new T.MeshStandardMaterial({color:part.kind==='bone'?0xefe1c4:0xe1bb7b,side:T.DoubleSide})
        materials.paint(m,part,true)
        const item=new T.Mesh(g,m)
        item.frustumCulled=false
        group.add(item)
      }
    }
    anatomy.update(frame,after)
    for(const item of group.children){
      item.geometry.attributes.position.needsUpdate=true
      item.geometry.computeVertexNormals()
    }
    return anatomy.parts
  }
  const lights=[[0xffefdd,3],[0xa9dfff,2.9],[0xe6f6ff,.44]].map(([color,n])=>new T.DirectionalLight(color,n))
  scene.add(...lights,new T.HemisphereLight(0xeafaff,0xd6baac,.72))
  const ball=new T.Mesh(new T.SphereGeometry(1,48,32),new T.MeshStandardMaterial({
    color:0x67e5d0,transparent:true,opacity:.36,roughness:.32,depthWrite:false}))
  scene.add(ball)
  const ivory=new T.Color(0xe2d4c3)
  const cool=new T.Color(0x38658c),mid=new T.Color(0x2dd0bc),hot=new T.Color(0xffc165)
  const color=new T.Color(),v=new T.Vector3(),worldUp=new T.Vector3(0,1,0)
  let angle=.7,drag
  canvas.addEventListener('pointerdown',e=>{
    canvas.setPointerCapture(e.pointerId);drag=[e.clientX,angle]
  })
  canvas.addEventListener('pointermove',e=>{
    if(drag){angle=drag[1]+.012*(e.clientX-drag[0]);onChange()}
  })
  canvas.addEventListener('lostpointercapture',()=>{drag=null})
  const ctx=guide.getContext('2d')
  function paint(frame,{view,close,outline}){
    const w=Math.floor(canvas.clientWidth/2),h=canvas.clientHeight
    if(!w||!h)return
    const factor=Math.min(2,window.devicePixelRatio||1)
    const width=Math.round(w*factor),height=Math.round(h*factor)
    if(guide.width!==2*width||guide.height!==height){
      renderer.setSize(width*2,height,false)
      guide.width=width*2;guide.height=height
    }
    ctx.setTransform(factor,0,0,factor,0,0)
    ctx.clearRect(0,0,2*w,h)
    renderer.setScissorTest(false)
    renderer.clear()
    if(view==='slice'){
      for(let i=0;i<2;i++){
        ctx.save();ctx.translate(w*i,0);section(ctx,frame,tri,w,h,i,outline,internal(frame,i));ctx.restore()
      }
      return
    }
    const {space,tool,probe}=frame
    cap.setFromNormalAndCoplanarPoint(space.up.clone().negate(),space.ankle.clone().addScaledVector(space.up,1.13*space.length))
    const center=space.ankle.clone().addScaledVector(space.up,space.length*(close?frame.section:.428))
      .addScaledVector(space.front,close?-.025:.018)
    const side=space.out.clone().multiplyScalar(Math.cos(angle)).addScaledVector(space.front,-Math.sin(angle))
    const size=Math.max(close?.249:.68,(close?.25:.38)*h/w)*space.length/.394
    camera.position.copy(center).add(side)
    camera.up.copy(worldUp)
    camera.lookAt(center)
    camera.top=size/2;camera.bottom=-size/2;camera.left=-size*w/(2*h);camera.right=-camera.left
    camera.updateProjectionMatrix();camera.updateMatrixWorld()
    lights[0].position.copy(side).addScaledVector(worldUp,1.45).addScaledVector(space.front,.60)
    lights[1].position.copy(side).negate().addScaledVector(space.front,-1.3).addScaledVector(worldUp,.35)
    lights[2].position.copy(space.front).negate().addScaledVector(side,.2)
    ball.visible=!!tool
    if(tool){
      ball.position.copy(tool)
      ball.scale.setScalar(probe.radius)
    }
    const project=(p,i)=>{
      const y=v.fromArray(p,i).sub(space.ankle).dot(space.up)
      v.fromArray(p,i).project(camera)
      return [(v.x+1)*w*.5,(1-v.y)*h*.5,y]
    }
    group.visible=view==='anatomy'
    skin.visible=!group.visible
    renderer.setScissorTest(true)
    for(let column=0;column<2;column++){
      const p=column?frame.positions:frame.before
      if(group.visible)internal(frame,column)
      for(const i of cells){
        const k=i*3
        if(column&&view==='delta'){
          const delta=Math.hypot(p[k]-frame.before[k],p[k+1]-frame.before[k+1],p[k+2]-frame.before[k+2])
          const f=Math.min(2,delta/.005)
          if(f<1)color.copy(cool).lerp(mid,f)
          else color.copy(mid).lerp(hot,f-1)
        }else color.copy(ivory)
        color.toArray(colors,k)
      }
      geometry.attributes.color.needsUpdate=true
      geometry.attributes.position.array.set(p)
      geometry.attributes.position.needsUpdate=true
      geometry.computeVertexNormals()
      renderer.setViewport(width*column,0,width,height)
      renderer.setScissor(width*column,0,width,height)
      renderer.render(scene,camera)
      if(tool){
        const [x,y]=project(tool.toArray(),0)
        ctx.beginPath()
        ctx.arc(x+column*w,y,h*probe.radius/size,0,Math.PI*2)
        ctx.strokeStyle='#78f4dc';ctx.lineWidth=1.2;ctx.stroke()
      }
    }
    if(outline)silhouette(ctx,frame.before,tri,project,w,h,space)
    const mm=h*.01/size
    ctx.fillStyle='#c9dbde'
    ctx.fillRect(16,h-16,mm,2)
    ctx.font='11px system-ui'
    ctx.fillText('10 mm',16,h-22)
  }
  function dispose(){
    geometry.dispose();ball.geometry.dispose();skin.material.dispose();ball.material.dispose()
    materials.dispose()
    for(const item of group.children){item.geometry.dispose();item.material.dispose()}
    renderer.dispose()
  }
  return {paint,reset(mode){angle=mode==='press'?.7:0},dispose}
}
