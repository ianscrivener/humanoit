import {solveArch} from '../dynamics/arch-load.js'
import {archFoot} from '../extremities/arch-foot.js'
import {archView} from './arch-view.js'
import {attr,button,div,h,pressed,span} from './ui.js'
import './calf-lab.css'
import './arch-lab.css'

export function openArchLab(ctx){
  const side=ctx.side==='right'?'Right':'Left'
  const foot=archFoot(ctx.runtime.root,ctx.model.rest,side==='Right'?1:0)
  ctx.motion.pause()
  const host=attr(h('dialog','calf-lab arch-lab'),{'aria-label':'Arch load'})
  const loads=[35,35,35,35,35],refresh=[]
  let view='Oblique',firmness=1,trial,scene,drag
  const eye={Side:[0,0],Oblique:[.66,.36],Sole:[0,-1.57]}
  let [yaw,tilt]=eye[view]
  const canvas=h('canvas','cl-scene'),guide=h('canvas','cl-guide')
  const panes=div('cl-pair',canvas,guide,
    div('cl-labels',span('','Rest'),span('','Loaded')))
  const camera=['Side','Oblique','Sole'].map(name=>button(name,()=>{
    view=name
    yaw=eye[name][0];tilt=eye[name][1]
    draw()
  }))
  function draw(){
    camera.forEach(b=>pressed(b,b.textContent===view))
    scene.draw(yaw,tilt,trial,loads)
  }
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId)
    drag=[e.clientX,e.clientY,yaw,tilt]
  }
  canvas.onpointermove=e=>{
    if(!drag||!canvas.hasPointerCapture(e.pointerId))return
    view=''
    yaw=drag[2]-(e.clientX-drag[0])*.01*foot.sign
    tilt=Math.max(-1.57,Math.min(1.57,drag[3]+(e.clientY-drag[1])*.01))
    draw()
  }
  canvas.onlostpointercapture=()=>{drag=null}
  const top=div('cl-top',
    div('cl-title',span('cl-status','Feet   /   '+side+' foot'),h('h1','','Arch load')),
    button('Close',()=>host.close()))
  const pair=div('cl-compare',div('cl-tools',div('cl-choices',camera),
    button('Reset',()=>{loads.fill(35);firmness=1;update()})),
    panes,div('cl-legend','Drag to turn · Gold: rest · Green: load by size · White: passive'))
  function range(label,min,max,step,get,set,format){
    const input=attr(h('input'),{type:'range',min,max,step,'aria-label':label})
    const out=h('output')
    input.oninput=()=>{set(input.valueAsNumber);update()}
    refresh.push(()=>{
      input.value=get()
      out.textContent=format(get())
      input.setAttribute('aria-valuetext',out.textContent)
    })
    return h('label','cl-range',label,out,input)
  }
  const rays=['1 · Big toe','2','3','4','5 · Little toe'].map((name,i)=>
    range('Ray '+name,0,100,1,()=>loads[i],f=>loads[i]=f,
      f=>f+' N  /  '+(trial.lift[i]*1000).toFixed(1)+' mm'))
  const stiffness=range('Stiffness',50,200,5,()=>Math.round(firmness*100),
    x=>firmness=x/100,x=>x+'%')
  function tile(label,read){
    const out=h('b')
    refresh.push(()=>out.textContent=read())
    return div('cl-tile',label,out)
  }
  const values=div('cl-numbers',
    tile('Clamp down',()=>-trial.reaction+' N'),
    tile('Clamp moment',()=>trial.moment.length().toFixed(2)+' N·m'),
    tile('Elastic energy',()=>trial.stored.toFixed(3)+' J'),
    tile('Axes at stops',()=>trial.stops+' / 18'))
  const status=attr(span('cl-status'),{role:'status'})
  const settings=div('cl-settings',
    h('p','cl-intro','Set an upward force under each metatarsal head. Read its vertical travel next to the force.'),
    div('cl-ranges',rays,stiffness),values,status)
  const note=div('cl-foot',h('strong','','Static test'),
    'Heel fixed. These are prescribed forces, not predicted ground pressure. No pose or clip is changed.')
  host.append(div('cl-wrap',top,div('cl-main',pair,settings),note))
  function update(){
    trial=solveArch(foot.model,loads,firmness)
    for(const f of refresh)f()
    const ok=trial.residual<1e-6
    status.classList.toggle('cl-warning',!ok)
    status.textContent=ok?'Equilibrium at the heel clamp':
      'Not settled · residual '+trial.residual.toExponential(1)+' N·m'
    draw()
  }
  const observer=new ResizeObserver(draw)
  function dispose(){
    observer.disconnect()
    scene?.dispose()
    host.remove()
  }
  document.body.append(host)
  try{
    host.showModal()
    scene=archView(canvas,guide,foot)
    update()
    observer.observe(panes)
    host.addEventListener('close',dispose,{once:true})
  }catch(error){dispose();throw error}
}
