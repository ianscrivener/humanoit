import assert from 'node:assert/strict'
import test from 'node:test'
import {createWizard,previewSlots} from '../../src/wizard/model.js'
import {overviewContent} from '../../src/wizard/overview.js'
import {nodePhase,phases,phaseLabel,workflowLabel} from '../../src/wizard/status.js'

test('the overview shows the template until the first of ten real views arrives',()=>{
  const {nodes}=createWizard()
  const {ideation,previews}=nodes
  ideation.messages.push({role:'user',images:['a','b','c']})
  const overview=node=>overviewContent(nodes,node,[])
  assert.equal(overview(ideation).caption,'3 refs')
  ideation.outputs.master='portrait'
  assert.deepEqual(overview(ideation).images,[{slot:'master',id:'portrait'}])
  previews.outputs.template='template'
  previews.status='working'
  assert.deepEqual(overview(previews).images,[{slot:'template',id:'template'}])
  assert.equal(overview(previews).caption,'Template')
  previews.outputs['hair-side']='profile'
  assert.equal(overview(previews).caption,'1/10')
  assert.equal(overview(previews).images.at(-1).id,'profile')
  for(const key of [...previewSlots].reverse())previews.outputs[key]=key
  previews.status='done'
  assert.equal(overview(previews).caption,'10/10')
  assert.deepEqual(overview(previews).images.map(item=>item.id),previewSlots)
})

test('only an editor sheet is a matched comparison, with previous and active fits distinguished',()=>{
  const {nodes}=createWizard()
  nodes.previews.status='approved'
  for(const slot of previewSlots)nodes.previews.outputs[slot]=slot
  const {head}=nodes
  head.status='working'
  const read=()=>overviewContent(nodes,head,[])
  head.outputs.comparison='older triptych'
  head.outputs['photo-comparison']='original photo collage'
  assert.deepEqual(read().images.map(item=>item.id),['face-front','face-side'])
  assert.equal(read().caption,'Refs')
  head.outputs['scan-view']='mesh'
  assert.equal(read().images[0].id,'mesh')
  head.outputs['review-sheet']='last submission'
  head.decision='rejected'
  assert.equal(read().caption,'Previous')
  head.outputs['fit-preview']='revision'
  assert.equal(read().kind,'matched')
  assert.equal(read().images[0].id,'revision')
  assert.equal(read().caption,undefined)
})

test('the overview prioritizes unfinished clothing, tracks all approvals and hides invalidated finals',()=>{
  const {nodes}=createWizard()
  const pieces=Array.from({length:6},(_,i)=>'apparel-'+i)
  for(const id of pieces)nodes[id]={id,status:'done',outputs:{front:id}}
  nodes['apparel-5'].status='working'
  nodes.clothing.status='working'
  const read=id=>overviewContent(nodes,nodes[id],pieces)
  assert.equal(read('clothing').caption,'5/6')
  assert.equal(read('clothing').rows[0].id,'apparel-5')
  assert.equal(read('clothing').rows.length,4)
  for(const id of ['head','body','hair'])nodes[id].status='approved'
  nodes.assembly.outputs.front='old'
  nodes.result.outputs.front='old'
  assert.equal(read('assembly').caption,'3/4')
  assert.equal(read('result').kind,'empty')
  nodes.result.status='review'
  nodes.result.outputs={brief:'ref',side:'left',front:'latest'}
  assert.deepEqual(read('result').images.map(item=>item.id),['latest','left'])
})

test('the graph distinguishes a clothing draft from a verified approval, including after user acceptance',()=>{
  const state=createWizard()
  const {nodes}=state
  state.started=true
  const piece=nodes['apparel-1']={id:'apparel-1',status:'working',outputs:{'fit-preview':'pair'}}
  nodes.clothing.status='working'
  assert.equal(overviewContent(nodes,piece,[]).caption,'Draft')
  piece.status='approved'
  piece.outputs={'review-sheet':'pair'}
  piece.apparel={draft:true,verdict:'REWORK'}
  const row=overviewContent(nodes,nodes.clothing,[piece.id]).rows[0]
  assert.equal(nodePhase(state,row),'acceptedDraft')
  assert.equal(phases[nodePhase(state,piece)].label,'Draft accepted')
  nodes.result.status='approved'
  assert.match(workflowLabel(state),/clothing draft/)
  piece.apparel={draft:false,verdict:'PASS'}
  assert.equal(nodePhase(state,piece),'approved')
  assert.equal(workflowLabel(state),'Approved')
})

test('zoomed-out cards name the wait and never hide pauses behind it',()=>{
  const node={wait:{for:'body'}}
  assert.equal(phaseLabel(node,'queued'),'Needs Body')
  assert.equal(phaseLabel(node,'paused'),'Paused')
  assert.equal(phaseLabel({},'queued'),'Queued')
  for(const reason of ['head','pieces','coordinator','user']){
    assert.notEqual(phaseLabel({wait:{for:reason}},'queued'),'Queued')
  }
})

test('garment cards crop their own sheet and prefer only current paired detail evidence',()=>{
  const {nodes}=createWizard()
  const outputs={'fit-preview':'draft','review-sheet':'previous','apparel-proof-detail-0':'detail'}
  const detail={slot:'apparel-proof-detail-0',imageId:'detail',kind:'detail',feature:'pocket',meta:{angle:'left'}}
  const piece={id:'apparel-3',title:'Jacket',status:'working',outputs,apparel:{proofs:[detail]}}
  const read=()=>overviewContent(nodes,piece,[])
  assert.deepEqual(read().piece,{kind:'detail',id:'detail',angle:'side',feature:'pocket'})
  detail.stale=true
  assert.equal(read().piece.id,'draft')
  detail.stale=false
  outputs[detail.slot]='replacement'
  assert.equal(read().piece.kind,'crop')
  delete outputs['fit-preview']
  piece.decision='rejected'
  assert.equal(read().caption,'Previous')
  assert.equal(read().piece.id,'previous')
  nodes.clothing.status='working'
  nodes.clothing.outputs['fit-preview']='outfit'
  assert.equal(overviewContent(nodes,nodes.clothing,[]).kind,'matched')
})

test('queued pieces show only approved references and distinguish garment framing',()=>{
  const {nodes}=createWizard()
  const piece={id:'apparel-7',status:'working',waiting:true,outputs:{front:'attachment'}}
  const read=title=>overviewContent(nodes,{...piece,title},[])
  assert.equal(read('Shirt').kind,'empty')
  nodes.previews.status='approved'
  nodes.previews.outputs={'dressed-front':'f','dressed-side':'s'}
  assert.equal(read('Backpack').piece.id,'s')
  assert.equal(read('Headphones').piece.kind,'reference')
  assert.equal(read('Beard').piece.id,'f')
  assert.equal(read('Shoes').caption,'Ref only')
  assert.deepEqual(read('Ivory dress shirt').piece,read('Shirt').piece)
  assert.deepEqual(read('Stubble and moustache').piece,read('Beard').piece)
  assert.deepEqual(read('Wristwatch').piece,read('Watch').piece)
  assert.ok(read('Shirt').piece.bottom<read('Jacket').piece.bottom)
  assert.ok(read('Shoes').piece.top>read('Jacket').piece.bottom)
  assert.ok(read('Headphones').piece.top<read('Beard').piece.top)
})
