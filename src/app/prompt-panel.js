// Animation → Library → Prompt. Type what the character does, get a clip.
import {currentCompanion,ensureCompanion} from '../platform/companion.js'
import {promptStatus,makeMotion} from '../motion/prompted.js'
import {pref,setPref} from './preferences.js'
import {attr,button,clamp,div,h,info,span,titleRow} from './ui.js'

const lengths={min:1,max:10,default:4}
const guide='https://github.com/azakhary/humanoit/blob/dev/docs/prompted-motion.md'
const hints={
  asking:'Checking for a motion provider…',
  connect:'Connect Companion so this page can reach the provider.',
  update:'Update Companion so this page can reach the provider.',
  off:'Start the provider, then check again.',
  loading:'Waiting for the motion provider.',
  lost:'The local editor has stopped. Start it, then check again.',
  invalid:'Humanoit can’t read the motion provider’s answer. Update the provider, or check that no other program uses its port.'
}

// player: add(clip,name) lists a clip, play(id) starts it, and task changes
// whenever a preview starts or stops.
export function promptPanel(ctx,player){
  const takes=new Map()
  let state='asking',problem,busy=false,shown=false,asked=0,timer
  let seconds=clamp(Number(pref('prompt.seconds',lengths.default))||lengths.default,lengths.min,lengths.max)
  const intro=info('Turn a sentence into a clip. Humanoit has no motion model, so this needs a motion provider running on this computer. Your prompts go to that provider, not to a Humanoit server.')
  const message=attr(info(''),{role:'status'})
  const connect=button('Connect companion',async()=>{
    connect.disabled=true
    try{
      const ok=await ensureCompanion('motion',{report:text=>ctx.notify(text)})
      // One that runs from a checkout cannot be updated from here.
      if(!ok&&currentCompanion()?.services.packages?.updates==='standalone')
        throw Error('This feature needs a newer Companion. Install the current version to continue.')
    }catch(error){ctx.error(error)}
    connect.disabled=false
    check()
  },'Link2','secondary fill')
  const again=button('Check again',async()=>{
    again.disabled=true
    await check()
    again.disabled=false
  },'RefreshCw','secondary fill')
  const setup=div('stack',intro,message,connect,again,
    h('p','hint',attr(h('a','','Setup guide'),{href:guide,target:'_blank',rel:'noopener'})))
  // The heading names the field, because text areas are never translated. The
  // example stays in English, which ARDY understands best.
  const heading=titleRow('Prompt')
  heading.firstChild.id='prompt-heading'
  const field=attr(h('textarea','prompt-text'),{rows:3,maxlength:2000,'aria-labelledby':'prompt-heading',
    placeholder:'walks forward, then waves'})
  const length=attr(h('input','prompt-seconds'),{type:'number',min:lengths.min,max:lengths.max,step:'any',
    'aria-label':'Seconds for each action'})
  length.value=String(seconds)
  const go=button('Make',make,'Sparkles','primary fill')
  const form=div('stack',field,div('prompt-row',h('label','prompt-length',span('','Seconds'),length),go),
    info('Prompts go to the motion provider on this computer. Clips last until you reload the page.'))
  // One area serves every rebuild, so typing survives a new clip.
  const area=div('pad stack prompt-panel',heading,setup,form)
  const ready=()=>{go.disabled=busy||!field.value.trim()}
  function paint(){
    form.hidden=state!=='ready'
    setup.hidden=!form.hidden
    intro.hidden=!['asking','connect','update','off'].includes(state)
    message.textContent=problem||hints[state]||''
    connect.hidden=!['connect','update'].includes(state)
    connect.lastElementChild.textContent=state==='update'?'Update Companion':'Connect companion'
    again.hidden=state==='asking'||!connect.hidden
    go.lastElementChild.textContent=busy?'Making…':'Make'
    ready()
  }
  field.oninput=()=>ready()
  field.onkeydown=e=>{
    // The key belongs to an input method, such as Pinyin. Safari marks the one
    // that confirms a word only with 229.
    if(e.isComposing||e.keyCode===229)return
    // The editor leaves Esc to a focused field. Here it ends the preview too.
    if(e.key==='Escape'){
      field.blur()
      if(ctx.motion.active||ctx.motion.loading)ctx.motion.cancelPreview()
    }
    if(e.key!=='Enter'||e.shiftKey)return
    e.preventDefault();make()
  }
  length.onchange=()=>{
    if(length.value&&Number.isFinite(+length.value))setPref('prompt.seconds',seconds=clamp(+length.value,lengths.min,lengths.max))
    length.value=String(seconds)
  }
  // Ask the provider only while the panel is on screen, and again whenever it
  // comes back, but not while it makes a clip.
  const visible=()=>shown&&!document.hidden
  async function check(){
    clearTimeout(timer)
    const turn=++asked,next=await promptStatus()
    if(turn!==asked)return
    state=next.state;problem=next.error
    paint()
    if(state==='loading'&&visible())timer=setTimeout(check,1500)
  }
  function watch(){
    clearTimeout(timer)
    if(visible()&&!busy)check()
  }
  new IntersectionObserver(changes=>{shown=changes.at(-1).isIntersecting;watch()}).observe(area)
  document.addEventListener('visibilitychange',watch)
  window.addEventListener('humanoit-companion-changed',watch)
  // The clip carries its prompt as a name, short enough for a heading. The
  // number of a repeat comes first, because the list cuts off long names.
  function nameOf(prompt){
    const line=prompt.replace(/[\s,]*\n\s*/g,', '),name=line.length>80?line.slice(0,79)+'…':line
    const take=(takes.get(name)||0)+1
    takes.set(name,take)
    return take>1?take+' · '+name:name
  }
  // Making a motion blocks nothing. A clip that finishes after the user opened
  // another page or preview is listed, without starting it.
  async function make(){
    const prompt=field.value.trim()
    if(busy||!prompt)return
    // An answer to a check under way no longer matters.
    busy=true;asked++;clearTimeout(timer);paint()
    const {task}=player
    try{
      const id=player.add(await makeMotion(prompt,seconds),nameOf(prompt))
      // Rebuilding another page would end a drag or a recording there. This
      // one is rebuilt when the user returns.
      const open=ctx.tab==='Animation'&&ctx.sub==='Library',stayed=open&&task===player.task
      busy=false
      if(open)ctx.panel(true)
      if(stayed)await player.play(id)
    }catch(error){
      busy=false;paint()
      // Closing the connection dialog needs no message.
      if(error.name!=='AbortError')ctx.error(error)
      watch()
    }
  }
  return function panel(){
    const typing=[field,length].find(x=>x===document.activeElement)
    if(typing)queueMicrotask(()=>typing.focus({preventScroll:true}))
    paint()
    return area
  }
}
