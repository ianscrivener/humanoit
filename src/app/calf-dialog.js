import {animateIdentity} from '../motion/frame.js'
import {footTests} from '../motion/foot-tests.js'
import {mountCalfLab} from './calf-lab.js'

// Private inspector: the renderer and solver own their buffers. Do not
// change the saved shape, export settings, timeline or native test clip.
export function openCalfLab(ctx){
  // Playback behind the modal would compete with the solver.
  ctx.motion.pause()
  const side=ctx.side==='right'?'right':'left'
  const body=ctx.runtime.root
  const s={...ctx.s,digits:{...ctx.s.digits,[side]:{...ctx.s.digits?.[side],calfResponse:100}}}
  const clip=animateIdentity(body,ctx.model,s,footTests.FootRaise)
  const host=document.createElement('dialog')
  document.body.append(host)
  let lab
  try{
    host.showModal()
    lab=mountCalfLab(host,{body,rest:ctx.model.rest,side,digits:s.digits,
      sample:t=>clip.pose(t,true),exit:()=>host.close()})
    host.addEventListener('close',()=>{lab.dispose();host.remove()},{once:true})
  }catch(error){host.remove();throw error}
}
