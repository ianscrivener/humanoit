import {controlFrame} from '../character/body-tree.js'
import {boneTwist,poseDrag,mirrorRotation} from '../posing/ik.js'
import {Quaternion,Vector3} from 'three'
import {clamp,div,pressed,span,tool} from './ui.js'
import {restoreKeys} from './reset.js'
import './pose-gizmo.css'

const axes=[new Vector3(1,0,0),new Vector3(0,1,0),new Vector3(0,0,1)]
const colors=['#ff6967','#7de095','#6daaff']
const zero=[0,0,0]
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]
const diff=(a,b)=>[a[0]-b[0],a[1]-b[1]]
const add=(a,b,f)=>[a[0]+f*b[0],a[1]+f*b[1]]
const unit=a=>a.map(v=>v/(Math.hypot(...a)||1))
const point=p=>p.map(x=>x.toFixed(1)).join(',')
const path=points=>'M'+points.map(point).join('L')
const rad=Math.PI/180
export const posing=ctx=>ctx.tab==='Pose'&&['Preview','Skeleton','Posture'].includes(ctx.sub)
const jointRotation=(m,i)=>i<0?new Quaternion():new Quaternion().fromArray(m.rotations,4*i).normalize()
const parentRotation=(ctx,i)=>jointRotation(ctx.model,controlFrame(ctx.body,i))

export function writeJoint(ctx,s,id,field,values,mirror=ctx.poseMirror){
  function put(key,v){
    if(v.some(x=>Math.abs(x)>1e-8))s[field][key]=v
    else delete s[field][key]
  }
  if(mirror&&field==='angles')mirrorRotation(ctx,id,values)
  put(id,values)
}

const segments={
  upperarm:'upper arm',uparm:'upper arm',lowerarm:'forearm',lowarm:'forearm',
  thigh:'thigh',upleg:'thigh',calf:'shin',lowleg:'shin',foot:'foot',clavicle:'collarbone'
}
export function boneLabel(start,end){
  const side=start.match(/^([lr])_|_([lr])$/)
  const label=segments[start.replace(/^[lr]_|_[lr]$/g,'')]
  if(label&&side)return ((side[1]??side[2])==='l'?'Left ':'Right ')+label
  return (start+' → '+end).replaceAll('_',' ')
}

// The ring is perpendicular to the segment, including in a rolled
// reference camera. Keep a thin ellipse when it would be edge-on.
function twistRing(from,to,cosine){
  const direction=diff(to,from),length=Math.hypot(...direction)
  const origin=add(from,direction,.5)
  const [x,y]=unit(direction)
  const r=clamp(length*.38,20,39)
  const depth=(cosine<0?-1:1)*Math.max(.27,Math.abs(cosine))
  const at=t=>add(add(origin,[-y,x],r*Math.cos(t)),[x,y],-r*depth*Math.sin(t))
  return {origin,ring:{r,at},radius:r}
}

function frame(ctx,root,reference){
  const {width,height}=root.getBoundingClientRect(),camera=reference?reference.camera:ctx.stage.camera
  const i=ctx.body.jointNames.indexOf(ctx.joint),m=ctx.model
  const center=new Vector3().fromArray(m.joints,3*i).add(ctx.stage.figure.group.position)
  const ndc=center.clone().project(camera)
  const project=p=>[(1+p.x)*width/2,(1-p.y)*height/2]
  const origin=project(ndc)
  if(ctx.boneEnd){
    const j=ctx.body.jointNames.indexOf(ctx.boneEnd)
    const tip=new Vector3().fromArray(m.joints,3*j).add(ctx.stage.figure.group.position)
    const axis=tip.clone().sub(center).normalize()
    const view=camera.isPerspectiveCamera?center.lerp(tip,.5).sub(camera.position).normalize():camera.getWorldDirection(new Vector3())
    return twistRing(origin,project(tip.project(camera)),axis.dot(view))
  }
  // Capture the cell's image plane at the picked joint's depth. A matched
  // perspective lens may be rolled, panned or looking off the nominal axis.
  const step=(x,y)=>new Vector3(ndc.x+2*x/width,ndc.y-2*y/height,ndc.z).unproject(camera).sub(center)
  const right=step(1,0),down=step(0,1),scale=right.length()
  const unproject=(dx,dy)=>right.clone().multiplyScalar(dx).addScaledVector(down,dy)
  const pixel=(v,n)=>project(center.clone().addScaledVector(v,scale*n).project(camera))
  const normal=right.clone().cross(down).normalize()
  const radius=clamp(Math.min(width,height)*.13,41,68)
  const directions=reference?[right.clone().normalize(),down.clone().normalize().negate()]:axes
  const arrows=directions.map((v,k)=>{
    const d=diff(pixel(v,radius),origin)
    const projection=Math.hypot(...d)/radius
    // An axis pointing straight at the camera gets a dashed depth grip.
    const depth=projection<.23
    const direction=depth?unit([-1,1]):unit(d)
    const [x,y]=add(origin,direction,radius+19)
    const sign=x<6||x>width-6||y<6||y>height-6?-1:1
    const dir=direction.map(n=>n*sign)
    const axis=axes.findIndex(a=>Math.abs(a.dot(v))>.99999)
    const label=axis<0?['H','V'][k]:((v.getComponent(axis)*sign<0?'−':'')+'XYZ'[axis])
    const color=axis<0?colors[k]:colors[axis]
    return {dir,depth,label,color,vector:v,tip:add(origin,dir,radius+7),speed:sign*scale/(depth?1:projection)}
  })
  const eye=camera.isPerspectiveCamera?camera.position.clone().sub(center):null
  const pixels=delta=>diff(project(center.clone().add(delta).project(camera)),origin)
  return {origin,unproject,radius,arrows,eye,pixels,normal,inverse:parentRotation(ctx,i).invert()}
}

function gizmo(f,active,grip){
  if(f.ring){
    const {at}=f.ring
    const circle=Array.from({length:65},(_,i)=>at(i*Math.PI/32))
    const [x,y]=at(grip)
    return '<g class="pose-axis twist-ring'+(active?' active':'')+'">'+
      '<path class="axis-line far" d="'+path(circle.slice(0,33))+'"/>'+
      '<path class="axis-line" d="'+path(circle.slice(32))+'"/>'+
      (active?'<circle class="twist-grip" cx="'+x+'" cy="'+y+'" r="4"/>':'')+
      '<path data-pose-handle="twist" class="axis-target" d="'+path(circle)+'Z"><title>Drag to twist this bone</title></path></g>'
  }
  let out=''
  for(const [k,{dir,tip,depth,label,color}] of f.arrows.entries()){
    const base=add(tip,dir,-11),cross=[-dir[1],dir[0]]
    const tipPath=path([tip,add(base,cross,5),add(base,cross,-5)])+'Z'
    const key='move'+k,d=path([add(f.origin,dir,8),tip])
    out+='<g class="pose-axis'+(active===key?' active':'')+'" style="--axis:'+color+'">'+
      '<path class="axis-line" '+(depth?'stroke-dasharray="4 4"':'')+' d="'+d+'"/>'+
      '<path data-pose-handle="'+key+'" class="axis-target" d="'+d+'"><title>Move '+label+'</title></path>'+
      '<path data-pose-handle="'+key+'" class="arrow-head" d="'+tipPath+'"/>'+
      '<text x="'+(tip[0]+dir[0]*10)+'" y="'+(tip[1]+dir[1]*10+4)+'">'+label+'</text></g>'
  }
  return '<g class="pose-gizmo">'+out+'</g>'
}

function rotationDrag({at,r},origin,start){
  let best=Infinity,t=0
  for(let i=0;i<180;i++){
    const a=i*Math.PI/90,d=Math.hypot(...diff(start,at(a)))
    if(d<best){best=d;t=a}
  }
  const tangent=unit(diff(at(t+.025),at(t-.025)))
  const u=diff(at(0),origin),v=diff(at(Math.PI/2),origin)
  const determinant=u[0]*v[1]-u[1]*v[0]
  // Near edge-on the inverse ellipse is unstable. Slide along its tangent.
  if(Math.abs(determinant)<r*r*.32)return {t,angle:d=>dot(d,tangent)/r/rad}
  const angle=([x,y])=>Math.atan2(u[0]*y-u[1]*x,x*v[1]-y*v[0])
  const p=diff(start,origin)
  let last=angle(p),total=0
  return {t,angle:d=>{
    const next=angle(add(p,d,1)),step=next-last
    last=next;total+=Math.atan2(Math.sin(step),Math.cos(step))
    return total/rad
  }}
}

export function poseGizmo(ctx,root,reference=null){
  let active=null,finish,targets=[],bones=[],grip=-Math.PI/2
  const name=span('pose-picked'),readout=span('pose-readout')
  const mirror=tool('FlipHorizontal2','Mirror paired joints',()=>{ctx.poseMirror=!ctx.poseMirror;ctx.repaint()},'pose-mirror')
  const close=tool('X','Deselect (Esc)',()=>ctx.selectJoint(null))
  const bar=div('pose-float',div('pose-caption',name,mirror,close),readout)
  root.append(bar)
  bar.hidden=true
  function draw(show,points=[],label,segments=[]){
    targets=points;bones=segments
    const hidden=!show
    if(bar.hidden!==hidden)bar.hidden=hidden
    if(!show)return ''
    bar.classList.toggle('dragging',!!active)
    const f=frame(ctx,root,reference),[x,y]=f.origin
    const w=root.clientWidth,h=root.clientHeight
    const gap=f.ring?f.radius+14:ctx.poseAxes?f.radius+26:32
    // Prefer an unobstructed spot outside the figure, even near a rail.
    const side=x>=w/2?1:-1
    const half=bar.offsetWidth/2,halfY=bar.offsetHeight/2
    const above=reference?36:6
    const spots=[[x+side*(gap+half),y],[x-side*(gap+half),y],[x,y-gap-halfY],[x,y+gap+halfY]]
    if(reference)spots.push([half,above+halfY],[w-half,above+halfY],[half,h-halfY-4],[w-half,h-halfY-4])
    let best=Infinity
    for(const [cx,cy] of spots){
      const left=clamp(cx-half,4,w-2*half-4),top=clamp(cy-halfY,above,h-2*halfY-6)
      const inside=([u,v],r)=>u>left-r&&u<left+2*half+r&&v>top-r&&v<top+2*halfY+r
      const score=(inside([x,y],gap-3)?1000:0)+targets.filter(t=>inside(t.a,t.radius)).length
      if(score>=best)continue
      best=score
      bar.style.transform='translate('+Math.round(left)+'px,'+Math.round(top)+'px)'
      if(!score)break
    }
    name.textContent=f.ring?boneLabel(ctx.joint,ctx.boneEnd):label||ctx.joint.replaceAll('_',' ')
    name.title=f.ring?ctx.joint+' → '+ctx.boneEnd:ctx.joint
    pressed(mirror,ctx.poseMirror)
    return active!=='plane'&&(f.ring||ctx.poseAxes)?gizmo(f,active,grip):''
  }
  // Projected hit areas overlap at the shoulders, knuckles and in profile.
  // Prefer a selected joint at the same spot so a side drag keeps its side.
  function pointerDown(event){
    if(event.button!==0||!event.isPrimary||ctx.loading)return
    const key=event.target.dataset.poseHandle
    const dot=event.target.dataset.joint
    const bone=event.target.dataset.bone
    if(!bone&&!key&&!dot&&!event.target.classList.contains('joint-hit'))return
    event.preventDefault();event.stopPropagation()
    if(document.activeElement?.matches('input,select'))document.activeElement.blur()
    if(key){start(event,key);return}
    if(bone){ctx.selectJoint(event.target.dataset.start,bone);return}
    if(!posing(ctx)){if(dot)ctx.selectJoint(dot);return}
    const rect=root.getBoundingClientRect()
    const x=event.clientX-rect.left,y=event.clientY-rect.top
    let nearest=dot,best=Infinity
    for(const {name,a,radius} of targets){
      const d=Math.hypot(x-a[0],y-a[1])
      const score=d-(name===ctx.joint?1.5:0)
      if(d<=radius&&score<best){best=score;nearest=name}
    }
    if(!nearest)return
    const selected=!ctx.boneEnd&&nearest===ctx.joint
    if(!selected)ctx.selectJoint(nearest)
    else if(reference)ctx.guides.paint()
    start(event,'plane')
  }
  function start(event,key){
    if(finish||ctx.loading||ctx.pending||!event.isPrimary)return
    const id=ctx.joint,f=frame(ctx,root,reference),k=key.startsWith('move')?Number(key.at(-1)):null
    const rect=root.getBoundingClientRect(),start=[event.clientX-rect.left,event.clientY-rect.top]
    const mirror=ctx.poseMirror&&!event.shiftKey
    const turn=key==='twist'&&rotationDrag(f.ring,f.origin,start)
    const twist=turn&&boneTwist(ctx,id,ctx.boneEnd,mirror)
    if(turn&&!twist)return
    const view={fixed:!!reference,eye:key==='plane'?f.eye:null,mirror}
    const solve=!turn&&poseDrag(ctx,id,reference||key==='plane'?f.normal:null,view)
    const base=ctx.s.translations[id]||zero
    const index=ctx.body.jointNames.indexOf(id)
    const point=()=>new Vector3().fromArray(ctx.model.joints,3*index)
    const initial=point()
    const orbit=ctx.stage.orbit,enabled=orbit.enabled
    ctx.view.stop();orbit.enabled=false
    const controller=new AbortController(),opts={signal:controller.signal,capture:true}
    const same=e=>e.pointerId==null||e.pointerId===event.pointerId
    let request=0,latest
    function apply(){
      request=0
      const d=latest
      active=key
      if(turn){
        const amount=clamp(turn.angle(d),-180,180)
        grip=turn.t+amount*rad
        readout.textContent='Twist · '+amount.toFixed(1)+'°'
        ctx.edit(s=>twist(s,amount),'drag')
        return
      }
      const a=f.arrows[k]
      const delta=key==='plane'?f.unproject(...d):a.vector.clone().multiplyScalar(dot(d,a.dir)*a.speed)
      const distance=key==='plane'?delta.length():delta.dot(a.vector)
      readout.textContent=(key==='plane'?'Move':a.label)+'  '+(distance*100).toFixed(2)+' cm'
      if(solve){
        ctx.edit(s=>solve(s,delta),'drag')
        const actual=point().sub(initial)
        const limited=key==='plane'?Math.hypot(...diff(f.pixels(actual),d))>3:Math.abs(actual.dot(a.vector)-distance)>.0025
        readout.textContent=(limited?'Limit · ':'Move · ')+(actual.length()*100).toFixed(1)+' cm'
        return
      }
      const next=delta.applyQuaternion(f.inverse).toArray().map((n,j)=>clamp(base[j]+n,-4,4))
      ctx.edit(s=>writeJoint(ctx,s,id,'translations',next),'drag')
    }
    // Pointer events can arrive faster than the display. Solve from the
    // press snapshot once per frame and never drop the last sample.
    const drag=e=>{
      if(!same(e))return
      const d=diff([e.clientX-rect.left,e.clientY-rect.top],start)
      if(!active&&!request&&Math.hypot(...d)<2)return
      latest=d
      if(!request)request=requestAnimationFrame(apply)
    }
    finish=(e,cancel=false)=>{
      if(!same(e))return
      if(request){
        cancelAnimationFrame(request)
        if(!cancel)apply()
      }
      controller.abort();orbit.enabled=enabled;finish=null;active=null;grip=-Math.PI/2
      if(ctx.pending){
        const before=ctx.pending.s
        ctx.edit(s=>{if(cancel)restoreKeys(s,before,['angles','translations','poseGround'])},'end')
      }else ctx.guides.paint()
    }
    window.addEventListener('pointermove',drag,opts)
    window.addEventListener('pointerup',e=>finish(e),opts)
    window.addEventListener('pointercancel',e=>finish(e,true),opts)
    window.addEventListener('blur',e=>finish(e,true),{signal:controller.signal})
    window.addEventListener('keydown',e=>{
      e.stopImmediatePropagation();e.preventDefault()
      if(e.key==='Escape')finish(e,true)
    },opts)
  }
  function shortcut(key){
    if(bar.hidden||!posing(ctx))return false
    if(key==='escape')ctx.selectJoint(null)
    else if(key==='g'){
      if(ctx.boneEnd)ctx.selectJoint(ctx.joint)
      ctx.poseAxes=true
      ctx.guides.paint()
    }else if(key==='r'){
      const next=bones.find(b=>b.start===ctx.joint)??bones.find(b=>b.end===ctx.joint)
      if(next&&!ctx.boneEnd)ctx.selectJoint(next.start,next.end)
    }else return false
    return true
  }
  return {draw,pointerDown,shortcut,get dragging(){return !!finish},dispose(){finish?.({},true);bar.remove()}}
}
