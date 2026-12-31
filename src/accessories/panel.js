import * as T from 'three'
import {h,div,span,button,info,select,section,toggle,titleRow,row,attr} from '../app/ui.js'
import {archetypes} from './catalog.mjs'
import {accessoryBudget,decodeSet} from './contract.mjs'
import {pairedAccessory} from './pair.js'
import './panel.css'

const ui=new WeakMap()
function guard(ctx,f){
  return async (...args)=>{try{await f(...args)}catch(e){ctx.error(e);ctx.panel(true)}}
}
function number(label,value,min,max,step,change){
  const field=attr(h('input','aw-number'),{type:'number','aria-label':label,min,max,step})
  field.value=Number(value.toFixed(4))
  field.onchange=()=>{if(!field.value||!field.checkValidity()){field.value=Number(value.toFixed(4));return}change(+field.value)}
  return field
}
function vector(ctx,label,value,min,max,unit,change){
  return row(label,div('aw-vector',value.map((v,k)=>{
    const axis='XYZ'[k]
    return h('label','',axis,number(label+' '+axis,v*unit,min,max,'any',guard(ctx,n=>{
      const next=value.slice();next[k]=n/unit;change(next)
    })))
  })))
}
export function accessoryPanel(ctx,api){
  if(!ui.has(api))ui.set(api,{kit:'cat',options:{},bones:new Map(),parts:new Map()})
  const state=ui.get(api)
  const a=api.selected
  api.clock=null
  if(a&&!a.parts[state.parts.get(a.id)??0])state.parts.delete(a.id)
  if(a&&!a.joints[state.bones.get(a.id)??0])state.bones.delete(a.id)
  const file=attr(h('input'),{type:'file',accept:'.json',hidden:true})
  file.onchange=guard(ctx,async()=>{
    const chosen=file.files[0]
    if(!chosen)return
    if(chosen.size>accessoryBudget)throw Error('Choose an accessory set under 48 MB.')
    const doc=ctx.s
    const items=decodeSet(new Uint8Array(await chosen.arrayBuffer()),doc.attachments)
    if(ctx.s!==doc)throw Error('The character changed. Select the file again.')
    api.install(items)
  })
  const glb=attr(h('input'),{type:'file',accept:'.glb',hidden:true})
  const setup=state.import??={anchor:'head',side:'center',clip:0}
  glb.onchange=guard(ctx,async()=>{
    const source=glb.files[0]
    if(!source)return
    if(source.size>accessoryBudget)throw Error('Choose a self-contained GLB under 48 MB.')
    const doc=ctx.s
    const {importAccessory}=await import('./import.mjs')
    const record=await importAccessory(T,await source.arrayBuffer(),{...setup,name:source.name})
    if(ctx.s!==doc)throw Error('The character changed. Select the file again.')
    const original=record.id
    for(let n=2;api.list().some(row=>row.id===record.id);n++)record.id=original+'_'+n
    api.install([record])
  })
  const root=div('aw-panel',file,glb,titleRow('Accessory workshop',
    button('Load set',()=>file.click(),'Upload','secondary','Import accessory JSON')))
  const loader=section(ctx,'Attach original GLB',[
    row('Anchor',select('GLB anchor',ctx.body.jointNames,setup.anchor,k=>{setup.anchor=k})),
    row('Side',select('GLB side',['center','left','right'],setup.side,k=>{setup.side=k})),
    row('Clip index',number('Clip index',setup.clip??0,0,1000,1,v=>{setup.clip=v})),
    info('Use metres with the socket at the origin. One rigid assembly or a single connected skin.'),
    button('Choose GLB',()=>glb.click(),'Upload','secondary fill')
  ])
  const o=state.options
  const option=(label,key,initial,min,max,step)=>row(label,number(label,o[key]??initial,min,max,step,v=>{o[key]=v}))
  const library=section(ctx,'Add a kit',[
    info('Editable procedural examples. Adjust the fit and materials for your character and check contact in motion.'),
    row('Archetype',select('Archetype',archetypes.map(k=>[k,k[0].toUpperCase()+k.slice(1)]),state.kit,k=>{
      state.kit=k;state.options={};ctx.panel(true)
    })),
    option('Length ×','length',1,.5,1.5,.05),option('Thickness ×','thickness',1,.5,1.5,.05),
    option('Segments','segments',10,3,24,1),option('Bend °','bend',0,-45,45,1),
    state.kit==='fox'&&option('Tails','tails',1,1,9,1),
    state.kit==='oni'&&option('Horns','horns',2,1,2,1),
    ['dog','bunny'].includes(state.kit)&&toggle('Fold ears',o.lop,v=>{o.lop=v}),
    state.kit==='merfolk'&&info('Includes ear and arm fins. The lower body keeps its legs.'),
    button('Add to character',guard(ctx,()=>api.addKit(state.kit,o)),'Plus','secondary fill')
  ],!a)
  if(!a){
    root.append(info('Import a local set or fit a kit to the character’s current joints.'),loader,library)
    return root
  }
  const patch=fields=>api.patch(a.id,fields,hasPair&&api.paired)
  const run=f=>guard(ctx,f)
  const single=(label,fn)=>button(label,run(fn),'','secondary')
  const rows=api.list()
  const hasPair=!!pairedAccessory(a,rows)
  root.append(div('aw-list',rows.map(r=>{
    const selectRow=button(r.label,()=>api.select(r.id),'','aw-label')
    selectRow.setAttribute('aria-pressed',String(a.id===r.id))
    return div('aw-piece',selectRow,
      button('',run(()=>api.patch(r.id,{visible:!r.visible})),r.visible?'Eye':'EyeOff','tool',(r.visible?'Hide ':'Show ')+r.label))
  })),div('aw-byline',span('',a.kind+' · '+a.joints.length+(a.joints.length===1?' joint':' joints')),span('',a.parts.length+(a.parts.length===1?' part':' parts'))),
  div('aw-actions',button(api.playing?'Pause':'Preview',run(()=>{
    if(api.playing)api.stop();else api.play()
    ctx.panel(true)
  }),api.playing?'Pause':'Play','primary'),single('Rewind',()=>{api.sample(0);ctx.panel(true)}),
  single('Check contact',async()=>{await api.inspect();ctx.panel(true)})))
  const duration=Math.max(6,...(a.tracks??[]).map(t=>t.times.at(-1)/(a.motion.sourceRate??1)))
  const time=attr(h('input','aw-time'),{type:'range','aria-label':'Sample time',min:0,max:duration,step:.005})
  time.value=api.time
  const stamp=span('',api.time.toFixed(2)+' s')
  api.clock=t=>{
    if(!time.isConnected)return
    time.value=t>+time.max?t%(+time.max):t
    stamp.textContent=t.toFixed(2)+' s'
  }
  time.oninput=()=>{api.sample(+time.value);stamp.textContent=(+time.value).toFixed(2)+' s'}
  time.onchange=()=>ctx.panel(true)
  root.append(div('aw-clock',time,stamp))
  if(api.diagnosis)root.append(info(api.diagnosis))
  if(hasPair)root.append(toggle('Mirror adjustments',api.paired,on=>{api.paired=on}))
  if(a.kind!=='rigid'){
    const fields=[]
    for(const [key,label,min,max,step] of [
      ['sourceRate','Source rate ×',.1,4,.001],['sourceGain','Source motion',0,1,.005],['socketFlap','Flap °',-90,90,1],
      ['spread','Spread °',-100,100,1],['fold','Fold °',-130,130,1],['link','Arm link',0,1,.01],
      ['curl','Curl °',-180,180,1],['twist','Twist °',-180,180,1],['sway','Sway °',-90,90,1],['speed','Sway Hz',0,5,.05]]){
      if((key==='sourceGain'||key==='sourceRate')&&!a.tracks?.length)continue
      if(['spread','fold','link','socketFlap'].includes(key)&&!a.joints.some(j=>j.role==='rib'))continue
      const value=a.motion[key]??(key==='speed'||key==='sourceGain'||key==='sourceRate'?1:0)
      const track=attr(h('input'),{type:'range','aria-label':label,min,max,step})
      track.value=value
      const readout=span('',String(value))
      track.oninput=()=>{readout.textContent=track.value}
      track.onchange=run(()=>patch({motion:{[key]:+track.value}}))
      fields.push(row(label,div('aw-track',track,readout)))
    }
    root.append(section(ctx,'Articulation',fields,true))
    const k=state.bones.get(a.id)??0
    root.append(section(ctx,'Joint pose',[
      select('Joint',a.joints.map((j,n)=>[n,j.name]),k,v=>{state.bones.set(a.id,+v);ctx.panel(true)}),
      vector(ctx,'Angles °',a.joints[k].pose??[0,0,0],-360,360,1,pose=>patch({joints:a.joints.map((j,n)=>n===k?{...j,pose}:j)}))
    ]))
  }
  const n=state.parts.get(a.id)??0
  const material=a.parts[n].material
  const color=attr(h('input'),{type:'color','aria-label':'Tint',value:material.color})
  const editMaterial=changes=>patch({parts:a.parts.map((p,k)=>k===n?{...p,material:{...material,...changes}}:p)})
  color.onchange=run(()=>editMaterial({color:color.value}))
  root.append(section(ctx,'Attachment',[
    row('Anchor',select('Anchor',ctx.body.jointNames,a.anchor,run(anchor=>patch({anchor})))),
    a.mounts?.length&&info(a.mounts.length+' mount zone(s) · Root contact is reported separately.'),
    vector(ctx,'Offset mm',a.offset,-3000,3000,1000,offset=>patch({offset})),
    vector(ctx,'Rotation °',a.rotation,-360,360,1,rotation=>patch({rotation})),
    vector(ctx,'Scale ×',a.scale,.05,5,1,scale=>patch({scale}))
  ],a.kind==='rigid'),section(ctx,'Material',[
    select('Part',a.parts.map((p,k)=>[k,p.name]),n,v=>{state.parts.set(a.id,+v);ctx.panel(true)}),
    row(material.name,color),
    ...(material.unlit?['opacity']:['roughness','metalness','opacity']).map(k=>row(k,number(k,material[k]??(k==='opacity'?1:0),0,1,'any',run(v=>editMaterial({[k]:v}))))),
    info(a.source.name)
  ]),loader,library,button('Remove selected',run(()=>api.remove(a.id)),'Trash2','secondary fill'),
  info('Keep an editable .humanoit copy. Choose Animation rig GLB for the full facial skeleton.'))
  return root
}
