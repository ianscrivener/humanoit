import {carryDefaults} from '../dynamics/body-momentum.js'
import {div,h,info,section,span,toggle} from './ui.js'

export function supportStudy(ctx,range,render){
  let enabled=false,load={...carryDefaults},sample,draw
  function read(value){
    sample=value
    draw?.()
  }
  function panel(){
    const controls=div('stack',toggle('Estimate whole-body support',enabled,value=>{
      enabled=value
      render()
      ctx.panel(true)
    }))
    draw=null
    if(enabled){
      const slider=(key,label,min,max,unit='cm')=>range(label,()=>load[key],x=>{
        load[key]=x
        render()
      },min,max,1,unit)
      const box=div('stack')
      const fmt=x=>Math.abs(x)<.05?'0.0':x.toFixed(1)
      function line(label){
        const cell=span('dyn-number','—')
        box.append(div('split',span('',label),cell))
        return cell
      }
      const summary=info('')
      const demand=line('Required up · N'),actual=line('Ground up · N')
      const residual=line('Unmet force · N'),torque=line('Unmet moment · N·m')
      const excess=line('Discarded · N·s')
      box.append(h('h3','','Left / right'))
      const foot=line('Support · N'),joint=line('Ankle · N·m'),drive=line('Active · N·m')
      const passive=line('Passive · N·m')
      const assist=line('Clip assist · N·m'),activeWork=line('Active work · J')
      const clipWork=line('Assist work · J'),rootWork=line('Root work · J')
      draw=()=>{
        box.hidden=!sample
        if(!sample){
          summary.textContent='Needs a live Dynamics frame with both legs and a complete torso.'
          return
        }
        const {body,applied,residual:r,ankles,driver}=sample
        const pair=select=>ankles.map(a=>fmt(select(a))).join(' / ')
        summary.textContent=fmt(body.person)+' kg body + '+fmt(body.load)+' kg load · '+
          (sample.impulse.pace?.load!=null?'stance estimate':body.dt?'centred · '+body.time.toFixed(2)+' s':'static estimate')
        demand.textContent=fmt(body.force[1])
        actual.textContent=fmt(applied.force[1])
        residual.textContent=fmt(Math.hypot(...r.force))
        torque.textContent=fmt(Math.hypot(...r.moment))
        excess.textContent=fmt(sample.impulse.discarded)
        foot.textContent=pair(a=>a.vertical)
        joint.textContent=pair(a=>a.terms.demand)
        drive.textContent=pair(a=>a.terms.active)
        passive.textContent=pair(a=>a.terms.passive)
        assist.textContent=pair(a=>a.terms.assist)
        activeWork.textContent=pair(a=>a.work.active)
        clipWork.textContent=pair(a=>a.work.assist)
        rootWork.textContent=fmt(driver.work.net)
      }
      controls.append(info('Input clip, one sample behind playback. Weight 100% = 70 kg. Offsets follow the torso from the hips.'),
        slider('carriedMass','Carried mass',0,60,'kg'),slider('carryForward','Forward offset',-60,60),
        slider('carrySide','Right ← offset → left',-60,60),slider('carryHeight','Height above hips',-30,90),
        summary,box,info('Assist is the ankle demand not met by muscle and passive tension. Signed work resets on seek. Root work is separate. No load is applied or saved.'))
      draw()
    }
    return section(ctx,'Support estimate',controls,true)
  }
  return {read,panel,inputs:()=>enabled?load:null,reset(){
    enabled=false
    load={...carryDefaults}
    sample=draw=null
  }}
}
