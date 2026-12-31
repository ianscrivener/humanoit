import assert from 'node:assert/strict'
import test from 'node:test'
import {createWizard,reduceWizard,previewSlots} from '../../src/wizard/model.js'
import {checkHeadOrder,headStep} from '../../src/wizard/head.js'
import {nodePhase} from '../../src/wizard/status.js'
import {dispatchWizard} from '../../src/automation/wizard.js'
import {commands} from '../../src/automation/wizard-protocol.js'
import {wizardInstructions} from '../../src/wizard/handoff.js'

function fixture(){
  let state=createWizard()
  const send=event=>state=reduceWizard(state,{stamp:"v1",...event})
  const image=()=>{const id=crypto.randomUUID();state.images[id]={id,name:'image',mimeType:'image/png'};return [id]}
  const output=(nodeId,slot)=>send({nodeId,slot,type:'output',images:image()})
  send({type:'start',images:image()})
  output('ideation','master')
  send({nodeId:'ideation',type:'progress',status:'review'})
  send({nodeId:'ideation',type:'approve'})
  for(const slot of previewSlots)output('previews',slot)
  send({type:'tripo',enabled:true})
  send({type:'approve',nodeId:'previews'})
  const scanId=crypto.randomUUID(),scanFile='wizard-head-'+scanId+'.glb'
  const scanned=()=>send({nodeId:'head',type:'scanned',scanId,scanFile})
  const preview=(safetyFlags=[])=>send({nodeId:'head',type:'surfacePreview',report:{samples:133,alignmentRmsMm:.9,meanMm:.2,p90Mm:.65,
    blinkSteps:101,motionFlags:0,addedPoints:3,safetyFlags}})
  const done=()=>send({nodeId:'head',type:'progress',status:'done',images:image()})
  return {current:()=>state,send,output,scanned,preview,done}
}

test('an enabled head scan takes precedence over the photo solve and cannot be silently skipped',()=>{
  const {send,scanned,current,done,preview,output}=fixture()
  const check=type=>checkHeadOrder(current(),{type,nodeId:'head'})
  assert.match(headStep(current()).action,/scan on head/)
  assert.throws(()=>check('fitPhotos'),/scan first/)
  assert.throws(()=>check('fitPortrait'),/scan first/)
  assert.throws(done,/recover/)
  assert.throws(()=>send({type:'progress',nodeId:'head',status:'review'}),/recover/)
  check('scan')
  scanned()
  assert.throws(()=>check('scan'),/already available/)
  assert.throws(()=>check('fitPhotos'),/3D Head/)
  assert.throws(()=>check('fitPortrait'),/Review/)
  assert.throws(done,/3D surface/)
  assert.throws(()=>output('head','scan-orbit'),/Invalid output/)
  output('head','triptych')
  preview()
  assert.throws(done,/3D surface/)
  send({nodeId:'head',type:'surfaceApplied'})
  assert.equal(current().nodes.head.outputs.triptych,undefined)
  check('fitPortrait')
  assert.match(headStep(current()).action,/front contours, side silhouette and curvature together.*lip-shape for photo-only geometry and lips for color/)
  assert.throws(done,/triptych, eyes, lips/)
  output('head','triptych')
  output('head','eyes')
  assert.throws(done,/lips/)
  output('head','lips')
  assert.match(headStep(current()).label,/motion/)
  assert.throws(done,/headVerdict/)
  const verdict=(role,reviewer=role,verdict='PASS')=>send({type:'headVerdict',nodeId:'head',role,reviewer,verdict,
    preview:current().nodes.head.outputs['fit-preview'],notes:'Matched',geometry:'Jaw checked',portrait:'Eyes checked',motion:'Blink checked'})
  send({type:'fitPreview',nodeId:'head',images:[current().nodes.head.outputs.eyes]})
  assert.throws(()=>verdict('lead'),/independent/)
  verdict('critic','critic','REWORK')
  assert.throws(()=>verdict('lead'),/Correct/)
  send({type:'fitPreview',nodeId:'head',images:[current().nodes.head.outputs.triptych]})
  verdict('critic')
  assert.throws(()=>verdict('lead','Critic'),/independent/)
  verdict('lead')
  assert.throws(()=>send({type:'progress',status:'review',nodeId:'head',stamp:'v2'}),/headVerdict/)
  output('head','eyes')
  assert.throws(done,/headVerdict/)
  verdict('critic')
  verdict('lead')
  done()
  assert.equal(current().nodes.head.status,'review')
  assert.equal(headStep(current()),undefined)
  send({type:'restart',nodeId:'head'})
  assert.equal(current().nodes.head.surface,undefined)
  assert.equal(current().nodes.head.scanFile,undefined)
})

test('a flagged candidate stays visible for correction and cannot be applied',()=>{
  const {scanned,send,preview,current}=fixture()
  scanned()
  preview(['motion'])
  const step=headStep(current())
  assert.match(step.label,/flagged/)
  assert.match(step.action,/motion/)
  assert.throws(()=>send({nodeId:'head',type:'surfaceApplied'}),/failed/)
  assert.equal(current().nodes.head.surface.decision,'preview')
})

test('a measured candidate may be declined explicitly, preserving the original',()=>{
  const {scanned,send,preview,current}=fixture()
  const retain=reason=>send({nodeId:'head',type:'retainHead',reason})
  assert.throws(()=>retain('Unmeasured'),/Measure/)
  scanned()
  preview()
  assert.throws(()=>retain(''),/Describe/)
  retain('Nostril placement regressed on the held-out side view.')
  assert.equal(current().nodes.head.surface.decision,'retained')
  assert.match(current().nodes.head.surface.reason,/Nostril/)
  assert.throws(()=>send({nodeId:'head',type:'surfaceApplied'}),/Measure/)
})

test('next step follows the current grants and the handoff leads with the surface workflow',async()=>{
  const {current,scanned,send}=fixture()
  const read=async files=>{
    const state=current()
    const cmd=async()=>({id:state.id,revision:state.revision,state})
    const name='humanoit_wizard_poll'
    return commands[name].outputSchema.parse(await dispatchWizard(cmd,{},name,{wizardId:state.id},{files,guard(){}})).state.nodes.head
  }
  assert.match((await read(true)).nextStep.label,/3D scan/)
  scanned()
  const hidden=await read(false)
  assert.equal(hidden.scanFile,undefined)
  assert.match(hidden.nextStep.label,/files/)
  assert.match((await read(true)).nextStep.action,/humanoit_head_overview/)
  assert.equal(current().nodes.head.nextStep,undefined)
  send({nodeId:'head',type:'pause'})
  assert.equal((await read(true)).nextStep,undefined)
  const text=await wizardInstructions(current().id,'https://editor.test',{enabled:false})
  assert.match(text,/autosave my work.*one verified working copy.*humanoit_save_project.*expectedFile.*mode:"autosave".*mode:"flush"/)
  assert.match(text,/3D scans.*head scan/i)
  assert.match(text,/guardMotion and refine/)
  assert.match(text,/humanoit:\/\/stylization.*humanoit_get_preview.*humanoit_set_preview/)
  assert.match(text,/fitPortrait/)
  assert.match(text,/local 3D lip fit in humanoit:\/\/face.*lower-lip slope.*Preserve a reviewed 3D fit/)
  assert.match(text,/triptych, eyes and lips/)
  assert.match(text,/face-front.*fitted bald front.*face-side.*fitted bald left profile/)
  assert.match(text,/fit-preview/)
  assert.match(text,/all four are approved/)
  assert.match(text,/status:"review".*each garment/)
  assert.match(text,/one owner per fit or related group/)
  assert.match(text,/agents:\[\].*wait.for.*wait.action/)
  assert.match(text,/review-sheet/)
})

test('only measured tool results can record applied geometry, and supported appearance stages are explicit',()=>{
  const {inputSchema}=commands.humanoit_wizard_update
  const wizardId=crypto.randomUUID()
  const parsed=event=>inputSchema.safeParse({wizardId,revision:3,event:{nodeId:'head',...event}}).success
  for(const type of ['surfacePreview','surfaceApplied','scanned'])assert.equal(parsed({type}),false)
  for(const stage of ['skin','complexion','eyes','brows','lighting','lips'])assert.equal(parsed({type:'fitPortrait',stage}),true)
  assert.equal(parsed({type:'fitPortrait',stage:'lips',imageId:'https://example.org'}),false)
  assert.equal(parsed({type:'fitPortrait',stage:'nose'}),false)
})

test('the artist can keep a face its critic did not pass, with the differences on record',()=>{
  const {scanned,send,preview,current,output}=fixture()
  const head=()=>current().nodes.head
  const accept=(extra={})=>send({type:'acceptDraft',nodeId:'head',reviewImage:head().outputs['fit-preview'],...extra})
  scanned()
  preview()
  send({nodeId:'head',type:'surfaceApplied'})
  for(const slot of ['triptych','eyes','lips'])output('head',slot)
  send({type:'fitPreview',nodeId:'head',images:[head().outputs.eyes]})
  assert.throws(accept,/critique/)
  send({type:'headVerdict',nodeId:'head',role:'critic',reviewer:'critic',verdict:'REWORK',
    preview:head().outputs['fit-preview'],notes:'Lid fold too round',portrait:'Under-eye skin too smooth'})
  assert.throws(()=>accept({stamp:'v2'}),/changed/)
  assert.throws(()=>accept({reviewImage:'old'}),/latest/)
  const sheet=head().outputs['fit-preview']
  accept()
  assert.equal(head().status,'approved')
  assert.equal(nodePhase(current(),head()),'acceptedDraft')
  assert.equal(head().outputs['review-sheet'],sheet)
  assert.deepEqual(head().accepted.exceptions,['REWORK · Lid fold too round','Under-eye skin too smooth'])
  assert.equal(head().headReviews.at(-1).verdict,'REWORK')
  send({type:'reject',nodeId:'head',text:'Fix the eyes',reviewImage:sheet})
  assert.equal(head().accepted,undefined)
  assert.equal(head().status,'ready')
  // The assistant can never send this decision itself.
  const wizardId=crypto.randomUUID()
  assert.equal(commands.humanoit_wizard_update.inputSchema.safeParse({wizardId,revision:1,
    event:{type:'acceptDraft',nodeId:'head',reviewImage:sheet}}).success,false)
})
