import {pendingDependencies} from './model.js'
import {isApparel} from './apparel.js'

// Report at milestones and before a live worker's two-minute timeout.
// Never advance the revision or interrupt work to refresh the UI.
export const reportLifetime=120000
export function workActivity(node,now=Date.now()){
  if(node.job)return 'working'
  if(node.waiting)return 'queued'
  if(!node.reportedAt||now-node.reportedAt>=reportLifetime)return 'inactive'
  return 'working'
}

export function nodePhase(state,node,now){
  const {status}=node
  if(status==='approved'&&(node.apparel?.draft||node.accepted))return 'acceptedDraft'
  if(state.paused&&['ready','working','review'].includes(status))return 'paused'
  if(status==='working')return workActivity(node,now)
  if(status==='ready'&&node.decision==='rejected')return 'rejected'
  if(node.id==='ideation'&&status==='ready'&&!node.summary&&!node.outputs.master){
    if(state.instructionsCopied)return state.started?'waiting':'copied'
    if(state.started)return 'handoff'
  }
  return status
}

export const phases={
  locked:{label:'Locked',color:'#645b54'},
  ready:{label:'Ready',color:'#86bebf'},
  handoff:{label:'Copy instructions',color:'#94bbff'},
  copied:{label:'Instructions copied',color:'#ff9f47'},
  waiting:{label:'Waiting for agent',color:'#ff9f47'},
  queued:{label:'Queued',color:'#ffb869'},
  inactive:{label:'No recent update',color:'#aca8a4'},
  working:{label:'In progress',color:'#59a9ff'},
  review:{label:'Needs review',color:'#ffd363'},
  paused:{label:'Paused',color:'#c6a4ff'},
  rejected:{label:'Rejected',color:'#ff7870'},
  error:{label:'Needs attention',color:'#ff8077'},
  acceptedDraft:{label:'Draft accepted',color:'#ffb869'},
  approved:{label:'Approved',color:'#76d7a0'},
  done:{label:'Complete',color:'#76d7a0'}
}

// Keep the blocker visible even in Fit all, where the card text is hidden.
const waitingLabels={body:'Needs Body',head:'Needs Head',pieces:'Needs pieces',
  user:'Needs your input',coordinator:'Writer queue'}
export function phaseLabel(node,phase){
  if(phase==='queued'&&Object.hasOwn(waitingLabels,node.wait?.for))return waitingLabels[node.wait.for]
  return phases[phase].label
}

export function workflowLabel(state,phase){
  const nodes=Object.values(state.nodes)
  const current=n=>phase?.[n.id]??nodePhase(state,n)
  const count=status=>nodes.filter(n=>current(n)===status).length
  if(state.paused)return 'Paused'
  if(state.nodes.result.status==='approved'){
    if(!count('acceptedDraft'))return 'Approved'
    return nodes.some(n=>n.apparel?.draft)?'Approved · Includes clothing draft':'Approved · Includes face draft'
  }
  if(!state.started)return state.instructionsCopied?'Instructions copied · Add references':'Add references to start'
  const rejected=nodes.filter(n=>current(n)==='rejected')
  if(rejected.length)return rejected.length===1?rejected[0].title+' rejected':rejected.length+' rejected'
  if(count('error'))return count('error')===1?'1 needs attention':count('error')+' need attention'
  if(count('review'))return count('review')+' awaiting review'
  const activity=[['working','in progress'],['queued','waiting'],['inactive','without recent updates']]
    .map(([key,label])=>count(key)?count(key)+' '+label:null).filter(Boolean)
  if(activity.length)return activity.join(' · ')
  const first=current(state.nodes.ideation)
  if(first==='handoff')return 'References saved · Copy LLM instructions'
  if(first==='waiting')return 'Instructions copied · Waiting for agent'
  if(count('paused'))return 'Steps paused'
  return 'Waiting for agent'
}

// Poll clients and the graph use the same dependency and activity snapshot.
// Only the independent design stage is available before the fit settles.
export function nodeSchedule(state,node,phase=nodePhase(state,node)){
  const {nodes}=state
  const group=state.paused&&!['approved','acceptedDraft','done'].includes(phase)?'paused':
    ({locked:'blocked',queued:'blocked',approved:'complete',acceptedDraft:'complete',done:'complete',
      rejected:'ready',handoff:'blocked',waiting:'ready',copied:'blocked'})[phase]??phase
  const support=isApparel(node.id)?'body':node.id==='hair'?'head':null
  const bindingReady=!!support&&nodes[support].status==='approved'&&['working','ready'].includes(group)
  const blockers=pendingDependencies(nodes,node)
  if(group==='paused')blockers.unshift(state.paused?'wizard':'user')
  else if(group==='review'||node.wait?.for==='user')blockers.push('user')
  else if(group==='blocked'&&!blockers.length)blockers.push(phase==='queued'?'coordinator':'user')
  let action=''
  if(group==='paused')action=state.paused?'Resume the wizard.':'Resume this step.'
  else if(phase==='waiting')action='Start ideation from the submitted references.'
  else if(phase==='locked')action=node.id==='assembly'?'Finish and approve each fit.':
    node.id==='result'?'Complete final fitting.':'Approve the reference images.'
  else if(phase==='queued')action=node.wait?.action||node.summary||'Coordinator to confirm the next assignment.'
  else if(group==='blocked')action=state.started?'Send the wizard instructions to your assistant.':'Add reference images.'
  else if(group==='review')action='Approve or request changes.'
  else if(group==='inactive')action='Check the last result and confirm the worker before resuming.'
  else if(group==='error')action='Check the last report and resolve the issue before retrying.'
  else if(phase==='rejected')action='Read the feedback and revise this step.'
  else if(support&&!bindingReady&&['ready','working'].includes(group))
    action='Design and draft now. Wait for '+nodes[support].title+' approval before binding.'
  else if(group==='ready')action=node.summary||'Coordinator to assign the next step.'
  else if(group==='working')action=node.summary||'Await the next progress report.'
  return {group,blockers,action,bindingReady}
}

export function scheduleText(state,node,phase){
  if(['waiting','handoff','copied'].includes(phase))return ''
  const {group,blockers,action}=nodeSchedule(state,node,phase)
  if(['complete','review'].includes(group)||['ready','working'].includes(group)&&action===node.summary)return ''
  const names=blockers.map(id=>{
    const dependency=state.nodes[id]
    if(!dependency)return {user:'you',coordinator:'coordinator',wizard:'wizard'}[id]
    return dependency.title+' ('+phases[nodePhase(state,dependency)].label+')'
  })
  return (group==='blocked'&&names.length?'Waiting for '+names.join(', ')+'. ':'')+action
}
