import {headScaleRange} from '../head/scale.js'
import {preference,setPref} from './preferences.js'
import {directLibrary} from '../platform/library-cache.js'
import {prepareAtlas} from '../head/tissue/atlas/index.js'
import {neckFitControls} from '../survey/neck.js'
import tables from '../epic/tables.js'
import {atlasKey} from '../../services/package-catalog.mjs'
import {faceMeasurement} from './selection-properties.js'
import {faceLibrary} from "./face-library.js"
import {pairedButton} from './dual-blend.js'
import {active as activeBlend,alignNeck,blendSources,latestSources,commitBlend,setBlendMode,setFaceBlend,hasLocal,removeBlendStep} from '../head/operations.js'
import {pickFaceDonor} from './face-donor-picker.js'
import {porePatterns} from '../skin/identity.js'
import {restoreKeys} from './reset.js'
import {featurePanel,lashPanel} from './dental-panel.js'
import {faceBalance} from '../precision/balance/panel.js'
import {anatomy} from '../head/anatomy.js'
import {readStroke,resetStroke} from '../head/strokes.js'
import {gazePad,setGaze,expressionControl} from './gaze.js'
import {pickBrowMotion} from './auto-align/fit-brow-motion.js'
import {ocularControls} from '../head/ocular.js'
import {blendPad} from './blend.js'
import {anatomyRows,precisionPanel,startPrecision,selectPrecision,regionPresets} from './precision-panel.js'
import {h,div,span,button,tool,choose,toggle,select,row,titleRow,info,slider,section,component,groupBy,fmt,pressed} from './ui.js'
import {allPresets} from '../head/catalog.js'
import {fidelitySwitch} from './fidelity-panel.js'
import {performanceControls} from '../head/performance.js'
import {faceSelect} from './face-select.js'
import {setFaceIdentity} from './face-recipe.js'
import {bodyPreset} from './studio-presets.js'
import {activePipeline} from '../studio/preview-pipelines.js'
const dimensions=['Horizontal','Vertical','Depth']
const axes=['Pitch','Yaw','Roll']
const scaleControl={id:'scale',label:'Head scale',step:.01,default:1,unit:'×'}
const faceDelta={id:'detailScale',label:'Global delta',min:0,max:1,step:.01,default:1}
const labelFor=v=>v.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/_/g,' ')
const shape=s=>s.head

export function headPanel(ctx){
  const head=ctx.body.head
  const fidelity=ctx.s.look.faceFidelity===true
  if(!head)return info('Load a Creator body to use the face tools.')
  const set=(key,value,refresh=true)=>ctx.edit(s=>s.head[key]=value,'commit',{panel:refresh})
  ctx.limitHeadScale??=preference('limitHeadScale')
  const scaleBounds=()=>headScaleRange(ctx.limitHeadScale)
  const creatorHead=(open=false)=>section(ctx,'Head parameters',[
    component(ctx,fidelity?{...faceDelta,label:'Fit correction'}:faceDelta,shape,{ends:true}),
    fidelity&&info('Reduce retained surface offsets to reveal the editable shape. This only affects faces with a fit correction.'),
    toggle('Limit head scale',ctx.limitHeadScale,limited=>{
      ctx.limitHeadScale=limited
      setPref('limitHeadScale',limited)
      ctx.panel(true)
    }),
    component(ctx,scaleControl,shape,{ends:true,inspect:true,bounds:scaleBounds}),
    !ctx.limitHeadScale&&info('Extreme scales can distort the neck and clothing fit.'),
    button('Reset head parameters',()=>ctx.edit(s=>{
      // Reset replaces the identity and clears from-body residuals.
      // The evaluator, landmark layout and current expression stay in place.
      const old=s.head
      setFaceIdentity(s,'neutral')
      for(const k of ['detailScale','hfVariant','hfStrength','hfFine','hfRegions','hfIterations','symmetry','added','removed','pins',
        'pairedLayout','markerSize','markerSpeed','bounds','hideDuringDrag','regularization','threshold','stabilize'])
        if(Object.hasOwn(old,k))s.head[k]=old[k]
    },'commit',{panel:true}),'RotateCcw','secondary fill','Use the default face while keeping the body and head scale'),
    button('Align neck to body',async()=>{
      if(!head.direct)await ctx.task('Preparing neck alignment…',()=>head.enableCreator())
      if(head.direct)ctx.edit(s=>alignNeck(s.head,ctx.pending.s.head),'commit',{panel:true})
    },'Link2','secondary fill','Restore the default neck patch and fit it to the current body')
  ],open)
  const manipulators=()=>section(ctx,'Manipulators',[
    component(ctx,{id:'markerSize',label:'Size',min:0,max:5,step:.05,default:1},shape),
    component(ctx,{id:'markerSpeed',label:'Speed',min:.01,max:1,step:.01,default:.2},shape),
    toggle('Hide others during drag',ctx.s.head.hideDuringDrag!==false,v=>set('hideDuringDrag',v))
  ])
  const sym=()=>toggle('Symmetry',ctx.s.head.symmetry,v=>ctx.edit(s=>{
    const h=s.head
    h.symmetry=v
    if(fidelity&&ctx.sub==='Blend'&&ctx.marker!=='global'&&!hasLocal(h)&&activeBlend(h.blend?.[ctx.marker]))
      (h.blendSides??={})[ctx.marker]=v
  },'commit',{panel:true}))
  const all={...head.presets,...head.nativePresets}
  if(ctx.s.head.preset?.startsWith('dna:'))all[ctx.s.head.preset]={label:ctx.s.attachments.face?.name||'Imported identity'}
  const grouped=(list,fn,limit=2)=>Object.entries(groupBy(list)).map(([group,controls],i)=>
    section(ctx,group,controls.map(fn),i<limit))
  if(ctx.sub==='Shape'||ctx.sub==='Precision'){
    const balance=ctx.balance??=faceBalance({
      rig:head,data:ctx.body,current:()=>ctx.s.head,
      look:()=>({...ctx.s.look,frame:-.5*(ctx.model?.values?.[28]??1.7)}),
      front:()=>ctx.dom.references.active?ctx.dom.references.showFaces('Front'):ctx.focus('head',false),
      paint:()=>ctx.dom.references.active?ctx.stage.render():ctx.guides.paint(),
      apply:head=>ctx.edit(s=>{s.head=head}),
      preview:proposal=>{
        // The pose evaluator shares vertex buffers across calls. Evaluate
        // the authored state again on release to restore those buffers.
        if(proposal)ctx.stage.update(ctx.fitIdentity(false,{...ctx.s,head:proposal}),ctx.s.look,false)
        else ctx.draw()
        ctx.guides.paint()
      }
    })
    ctx.watch(balance.refresh)
    const shapeEdit=(id,phase,write)=>ctx.edit(s=>{
      write(s)
      if(phase!=='drag')balance.follow(ctx.pending.s.head,id)
    },phase)
    const shapeRow=c=>{
      const initial=()=>allPresets[ctx.s.head.preset]?.values?.[c.id]??0
      return slider(ctx,c,()=>ctx.s.head.values[c.id]??initial(),(v,p)=>shapeEdit(c.id,p,s=>s.head.values[c.id]=v),{
        inspect:true,aria:c.group+' '+c.label,saved:s=>s.head.values[c.id]??allPresets[s.head.preset]?.values?.[c.id]??0,
        restore:base=>ctx.edit(s=>{
          if(base.head.preset===s.head.preset&&base.head.values[c.id]==null)delete s.head.values[c.id]
          else s.head.values[c.id]=base.head.values[c.id]??allPresets[base.head.preset]?.values?.[c.id]??0
        })})
    }
    if(ctx.sub==='Precision')return precisionPanel(ctx,balance,shapeEdit,shapeRow)
    if(ctx.tab==='Eyes'){
      const side=ctx.eyeSelection[0].toUpperCase()+ctx.eyeSelection.slice(1)
      const {apply,presets}=regionPresets(ctx,'Eyes',side)
      const rows=controls=>anatomyRows(ctx,controls,shapeEdit,side)
      return div('eye-shape',
        div('pad stack',titleRow('Lid presets',button('Default lids',()=>apply({}),'RotateCcw','link')),div('chip-grid',presets)),
        section(ctx,'Eyeballs',rows(ocularControls.slice(0,4)),true),
        section(ctx,'Lids and folds',rows(ocularControls.slice(4)),true),
        section(ctx,'Eye shape · both sides',head.controls.filter(c=>c.group==='Eyes').map(shapeRow),true),
        lashPanel(ctx))
    }
    const neckRows=neckFitControls.map(control=>{
      const read=s=>s.head.neckFit?.[control.id]??0
      return slider(ctx,control,()=>read(ctx.s),(value,phase)=>ctx.edit(s=>{
        const fit=s.head.neckFit??={}
        if(value)fit[control.id]=value
        else delete fit[control.id]
        if(!Object.keys(fit).length)delete s.head.neckFit
      },phase,{neck:true}),{saved:read})
    })
    function changeHead(id){
      ctx.edit(s=>setFaceIdentity(s,id),'commit',{panel:true})
    }
    const restore=button('Restore original head',()=>changeHead(ctx.file?.faceId||bodyPreset(ctx.s.preset)?.face||'neutral'),'RotateCcw','secondary fill')
    const shortcuts=div('face-shortcuts',
      button('Eyes & lids',()=>ctx.switchTab('Eyes',false,'Shape'),'','secondary','Adjust the eyes individually'),
      button('Brows',()=>{ctx.tabs.Hair='Brows & lashes';ctx.switchTab('Hair')},'','secondary','Edit brows and lashes'),
      button('Lips',()=>selectPrecision(ctx,'Lips'),'','secondary','Adjust the lips'))
    const frameTools=div('face-shortcuts',...['Skeleton','Tissue','Brows'].map(region=>
      button(region==='Brows'?'Brow shape':region,()=>selectPrecision(ctx,region),'','secondary')))
    const panel=div('param-body',
      faceLibrary(ctx),
      fidelitySwitch(ctx),
      div('pad stack',balance.root,frameTools,shortcuts,
        button('Surface smoothing',()=>{startPrecision(ctx,'Smooth');ctx.switchSub('Precision')},'Brush','secondary fill','Smooth or restore a spot directly on the face')),
      section(ctx,'Neck fit',neckRows,true),
      creatorHead(true),
      section(ctx,'Additional shape controls',[
        ...(Object.keys(head.nativePresets??{}).length||ctx.s.head.preset?.startsWith('dna:')?
          [faceSelect('Source identity',{'':'Choose source identity…',...all},'',changeHead)]:[]),
        restore,
        component(ctx,{id:'neckInfluence',label:'Face influence on neck',min:0,max:1,step:.01,default:1},shape),
        component(ctx,{id:'globalDelta',label:'Identity strength',min:0,max:2,step:.01,default:1,unit:'×'},shape)
      ],true))
    const pairedRows=controls=>anatomyRows(ctx,controls,shapeEdit)
    panel.append(section(ctx,'Eyeballs and lids',[
      button('Iris color and texture',()=>ctx.switchTab('Eyes',false,'Iris'),'Palette','secondary fill'),
      button('Eye shape and lids',()=>ctx.switchTab('Eyes',false,'Shape'),'Focus','secondary fill'),
      button('Gaze and blinks',()=>ctx.switchTab('Eyes',false,'Motion'),'Eye','secondary fill')]))
    for(const key of ['Upper jaw','Lower jaw']){
      panel.append(section(ctx,key,[button('Edit each side',()=>selectPrecision(ctx,key),'SlidersHorizontal','secondary fill'),...pairedRows(anatomy[key])],false))
    }
    const region=ctx.reliefRegion||head.gizmos[0]?.id||'nose'
    const relief=[]
    if(fidelity&&head.reliefCount){
      // A texture index identifies a legacy measured surface. The procedural
      // presets below are artistic pairings and never track skin tone edits.
      const look=ctx.s.look
      const index=look.skinSource==='creator'?look.creatorSkin?.Skin?.FaceTextureIndex:null
      const match=(name,variant,strength)=>button(name,()=>ctx.edit(s=>{
        Object.assign(s.head,{hfVariant:variant,hfFine:true,hfStrength:strength})
      },'commit',{panel:true}),'Layers','secondary fill')
      if(Number.isInteger(index)&&index>=0&&index<head.reliefCount)relief.push(match('Use Creator texture relief',index+1,1))
      const pattern=porePatterns[look.skinPorePattern]??porePatterns[1]
      relief.push(match('Pair with '+pattern.name.toLowerCase()+' pores',1+porePatterns.indexOf(pattern)%head.reliefCount,
        Math.round(75*pattern.depth)/100))
      relief.push(toggle('Shallow relief',ctx.s.head.hfFine===true,v=>set('hfFine',v)),
        info('Shallow relief filters out broad changes and limits offsets to 0.35 mm. The pore pairing is a starting preset.'))
    }
    if(head.reliefCount)panel.append(section(ctx,'Surface relief',[
      ...relief,
      component(ctx,{id:'hfVariant',label:'Relief variant',min:0,max:head.reliefCount,step:1,default:0},shape,{ends:true}),
      component(ctx,{id:'hfStrength',label:fidelity?'Fine relief strength':'Texture position offset',min:0,max:1,step:.01,default:1},shape),
      select('Relief region',head.gizmos,region,id=>{ctx.reliefRegion=id;ctx.panel(true)}),
      component(ctx,{id:region,label:'Regional strength',min:0,max:1,step:.01,default:1},s=>s.head.hfRegions),
      info('Variant 0 turns relief off. Choose a numbered variant to layer fine surface detail onto the face.')
    ],fidelity))
    else if(fidelity)panel.append(section(ctx,'Surface relief',[info('This head has no relief data. Shape and fit correction remain editable.')]))
    panel.append(...grouped(head.controls.filter(c=>c.group!=='Eyes'),shapeRow))
    return panel
  }
  if(ctx.sub==='Expression'){
    const anime=ctx.s.look.animeFace&&activePipeline(ctx.s.look).id==='anime'
    const presets=div('chip-grid')
    for(const [id,e] of Object.entries(head.expressionPresets)){
      if(anime&&!['neutral','smile','laugh','surprise','blink'].includes(id))continue
      const b=button(e.label,()=>ctx.edit(s=>{s.head.expression={...e.values};s.head.rawExpression={}},'commit',{panel:true}),'','chip')
      b.dataset.id=id;presets.append(b)
      ctx.watch(()=>pressed(b,JSON.stringify(ctx.s.head.expression)===JSON.stringify(e.values)&&!Object.keys(ctx.s.head.rawExpression).length))
    }
    const target=gazePad(()=>ctx.s.head.expression,(x,y,phase)=>ctx.edit(s=>setGaze(s.head,x,y),phase))
    ctx.watch(target.refresh)
    if(anime){
      const supported=['blink','blinkL','blinkR','squint','browRaise','smile','purse','jawOpen']
      return div('param-body',div('pad stack',titleRow('Anime face rig'),presets,target.root,ctx.eyes.control,
        info('These expressions drive the illustrated face in Full view.')),
        grouped(head.expressions.filter(c=>supported.includes(c.id)),c=>component(ctx,c,s=>s.head.expression),4))
    }
    async function withAtlas(action){
      const state=ctx.s
      try{
        await prepareAtlas()
        if(ctx.s===state&&ctx.tab==='Face'&&ctx.sub==='Expression')return await action()
      }catch(error){ctx.panel(true);ctx.error(error)}
    }
    const anatomySetup=directLibrary?null:info('Facial anatomy is required for upper-face tissue simulation.')
    const install=directLibrary?null:button('Set up facial anatomy',async()=>{
      install.disabled=true
      try{
        const {ensureModel}=await import('./package-install.js')
        if(await ensureModel('anatomy'))anatomySetup.textContent='Facial anatomy verified. Save and reload to use it.'
      }catch(e){anatomySetup.textContent=e.message}
      finally{install.disabled=false}
    },'Download','secondary fill')
    const panel=div('param-body',div('pad stack',titleRow('Preview expression'),presets,target.root,ctx.eyes.control),
      fidelitySwitch(ctx),
      fidelity&&section(ctx,'Facial performance',[
        info('Side controls add to the broader expression. Lip seal brings the lips together until the opening exceeds their reach.'),
        ...performanceControls.map(c=>component(ctx,c,s=>s.head.expression,{aria:c.group+' '+c.label}))
      ],true),
      section(ctx,'Brow motion',!directLibrary&&!tables[atlasKey]?[anatomySetup,install]:[
        toggle('Simulate upper-face tissue',ctx.s.head.tissue===true,v=>v?withAtlas(()=>set('tissue',true)):set('tissue',false)),
        info(ctx.s.head.tissue===true?'Furrow, Question and the Brow muscles sliders contract tissue beneath the skin. Direct rig controls still move joints.':'Brow muscles drive the joint rig. Enable tissue simulation for muscle contraction and sliding.'),
        button('Inspect anatomy',()=>withAtlas(async()=>{
          const {tissueView}=await import('./tissue-view.js')
          tissueView(ctx)
        }),'Bone','secondary fill'),
        button('Fit brow motion from photo',()=>pickBrowMotion(ctx),'Image','secondary fill'),
        info('Use a neutral Front reference, then choose a second photo of the same face making an expression from the same angle. Fitting enables tissue simulation.')
      ],true),
      grouped(head.expressions,c=>expressionControl(ctx,c,{aria:c.group+' '+c.label})))
    const raw=head.rawControls
    const key=raw.includes(ctx.rawKey)?ctx.rawKey:raw[0];ctx.rawKey=key
    const index=raw.indexOf(key)
    const direct=select('Rig control',raw.map(k=>[k,labelFor(k)]),key,k=>{ctx.rawKey=k;ctx.panel(true)})
    const ctrl=slider(ctx,{label:'Activation',min:0,max:1,step:.01},()=>ctx.s.head.rawExpression[key]??ctx.model.head?.raw?.[index]??0,(v,p)=>ctx.edit(s=>s.head.rawExpression[key]=v,p),{
      saved:s=>s.head.rawExpression[key],current:s=>s.head.rawExpression[key],
      restore:base=>ctx.edit(s=>{
        if(base.head.rawExpression[key]==null)delete s.head.rawExpression[key]
        else s.head.rawExpression[key]=base.head.rawExpression[key]
      })})
    panel.append(section(ctx,'Raw rig controls',[direct,ctrl,button('Clear overrides',()=>set('rawExpression',{}),'RotateCcw','secondary')]))
    return panel
  }
  if(ctx.sub==='Features')return featurePanel(ctx)
  if(ctx.sub==='Measure'){
    const table=div('read-table')
    for(const m of head.measure(ctx.model)){
      const value=span('number')
      const b=h('button','read-row',span('metric-name',m.label),value)
      ctx.watch(()=>{value.textContent=fmt(head.measure(ctx.model).find(x=>x.id===m.id)?.value,2)+' mm';pressed(b,ctx.gauge===m.id)})
      b.onclick=()=>{
        ctx.gauge=ctx.gauge===m.id?null:m.id
        ctx.inspector.select(ctx.gauge==null?null:faceMeasurement(ctx,m))
        ctx.repaint()
      }
      table.append(b)
    }
    return div('pad stack',titleRow('Landmark distances'),info('Select a distance to show both landmarks. Measurements follow the current expression.'),table)
  }
  const sculpt=ctx.sub==='Sculpt',blending=ctx.sub==='Blend'
  const list=sculpt?head.markers(ctx.s.head):head.gizmos
  const selected=list.find(x=>x.id===ctx.marker)||list.find(x=>x.vertex===17088||x.id==='nose')||list[0]
  ctx.marker=selected?.id
  const panel=div('param-body')
  const upper=div('pad stack',div('split',sym(),toggle('Markers',ctx.markers,v=>{ctx.markers=v;ctx.repaint()})))
  if(blending)upper.prepend(fidelitySwitch(ctx))
  if(sculpt){
    const add=pressed(button(ctx.adding?'Select on mesh':'Add marker',()=>{ctx.adding=!ctx.adding;ctx.panel(true)},'Plus','secondary small'),ctx.adding)
    const restore=button('Restore',()=>ctx.edit(s=>{s.head.added=[];s.head.removed=[];s.head.pins=[];s.head.edits={};s.head.strokes={};for(const step of s.head.appliedBlends||[])if(step.strokes)step.strokes={};s.head.pairedLayout=true},'commit',{panel:true}),'RotateCcw','secondary small')
    upper.append(div('split',add,restore))
    if(!head.direct)upper.append(button('Load Creator solver',()=>ctx.prepareSculpt(),'RefreshCw','secondary small'))
  }
  const choices=list.map(x=>[x.id,x.label]).sort((a,b)=>a[1].localeCompare(b[1]))
  if(blending)choices.unshift(['global','Whole head'])
  if(blending&&ctx.globalBlend)ctx.marker='global'
  upper.append(select(sculpt?'Landmark':'Region',choices,ctx.marker,id=>ctx.selectMarker(id,true)))
  if(!sculpt&&!blending)upper.append(choose('Manipulator mode',[['screen','Screen'],['move','Move'],['rotate','Rotate'],['scale','Scale']],ctx.faceTool||'screen',v=>{ctx.faceTool=v;ctx.panel(true);ctx.repaint()}))
  if(!blending)upper.append(info(sculpt?
    'Ctrl-click to add or remove a landmark pair. Shift-drag adjusts depth. Alt-click pins a point.':
    'Q for screen, W for move, E for rotate, R for scale. '+(!ctx.faceTool||ctx.faceTool==='screen'?'Shift-drag adjusts depth.':'Select a region and drag a handle.')))
  panel.append(upper)
  if(blending){
    const id=ctx.marker
    const current=(s=ctx.s)=>blendSources(s.head,id)
    const h=ctx.s.head
    const mode=h.blendMode||'both',separate=mode==='separate'
    const changeMode=v=>ctx.edit(s=>setBlendMode(s.head,id,v),'commit',{panel:true})
    const modes=[['both','Both'],['proportions','Proportions'],['features','Features']]
    const blend=div('pad stack',titleRow('Blend mode'))
    if(fidelity||['placement','volume','separate'].includes(mode)){
      const choices=[['both','Placement and volume'],['placement','Placement only'],['volume','Volume only'],['separate','Independent weights']]
      if(!choices.some(([id])=>id===mode))choices.push(...modes.slice(1))
      blend.append(select('Head blend mode',choices,mode,changeMode),
        info(separate?'Set placement and volume separately for each source. The wheel adjusts both together.':
          mode==='placement'?'Move and rotate features while keeping their size and shape.':
          mode==='volume'?'Blend size and local shape while keeping the current placement.':
          id==='global'?'The neck stays attached to the current body.':'Placement follows the surrounding features.'))
    }else blend.append(choose('Head blend mode',modes,mode,changeMode))
    const apply=(items,phase='commit',redraw=true,restart=false)=>ctx.edit(s=>{
      setFaceBlend(s.head,ctx.pending.s.head,id,items,{restart})
    },phase,{panel:redraw})
    ctx.blendDrag=null
    const previous=latestSources(h)
    const available=Object.keys(all).filter(k=>k!==h.preset&&k!=='neutral')
    const defaultKeys=available.slice(0,3)
    const donors=current().length?current():previous.length?previous:defaultKeys.map(preset=>({preset,weight:0}))
    if(donors.length){
      const labels=donors.map(v=>v.label||all[v.preset]?.label||allPresets[v.preset]?.label||v.preset.replace(/^ue:/,''))
      const read=()=>current().map(v=>v.weight)
      const mix=(items,w)=>items.map((x,i)=>({...x,weight:w[i]||0,...(separate?{volumeWeight:w[i]||0}:{})}))
      const move=(w,p)=>apply(mix(current(),w),p,false)
      // Viewport gestures are relative to the complete face on press. The
      // inspector pad edits the current preview weights until Apply blend.
      ctx.blendDrag={labels,keys:donors.map(d=>d.preset),read,
        cancel:()=>{if(ctx.pending)ctx.edit(s=>{s.head=structuredClone(ctx.pending.s.head)},'end',{panel:true})},apply:(w,p)=>p==='end'?ctx.edit(()=>{},'end',{panel:true}):
        apply(mix(donors,w),p,false,true)}
      if(current().length)blend.append(blendPad(ctx,labels,read,move))
      else if(previous.length)blend.append(button('Use previous sources',()=>apply(donors),'Blend','secondary fill'))
    }
    current().forEach((op,i)=>{
      const change=(diff,phase,redraw)=>apply(current().map((x,j)=>j===i?{...x,...diff}:x),phase,redraw)
      const source=op.recipe?button(op.label,()=>pickFaceDonor(ctx,row=>change({...row,weight:op.weight})),'ScanFace','secondary','Change source face'):
        faceSelect('Source face '+(i+1),all,op.preset,v=>change({preset:v}))
      blend.append(div('split',source,tool('X','Remove source '+(i+1),()=>apply(current().filter((_,j)=>j!==i)))))
      const influence=(key,label)=>{
        const read=s=>current(s)[i]?.[key]??current(s)[i]?.weight??0
        return slider(ctx,{label,min:0,max:1,step:.01},()=>read(ctx.s),(v,p)=>change({[key]:v},p,false),{saved:read,aria:label+' · source '+(i+1)})
      }
      blend.append(influence('weight',separate?'Placement':'Influence'))
      if(separate)blend.append(influence('volumeWeight','Volume'))
    })
    if(fidelity&&current().length<3)blend.append(button('Add saved face',()=>pickFaceDonor(ctx,row=>apply([...current(),row])),'Library','secondary fill'))
    const next=available.find(k=>!current().some(r=>r.preset===k))
    if(current().length<3&&next){
      blend.append(button('Add source',()=>apply([...current(),{preset:next,weight:.4}]),'Plus','secondary fill'))
    }
    if(!current().length&&defaultKeys.length===3)blend.append(button('Use three presets',()=>{
      apply(defaultKeys.map(preset=>({preset,weight:0})))
    },'Blend','secondary fill'))
    if(current().length){
      const keep=button('Apply blend',()=>ctx.edit(s=>commitBlend(s.head,ctx.pending.s.head),'commit',{panel:true}),'Check','primary fill')
      ctx.watch(()=>keep.disabled=!activeBlend(current()))
      blend.append(keep)
      if(fidelity){
        const cancel=button('Cancel preview',()=>apply([]),'RotateCcw','secondary fill')
        ctx.watch(()=>cancel.disabled=!activeBlend(current()))
        blend.append(cancel)
      }
      if(id==='global'){
        const both=pairedButton(ctx,current().map(d=>d.preset),'face',()=>current().map(d=>d.weight))
        if(both)blend.append(both)
      }
    }
    blend.append(info(donors.length?'Drag a region to blend from its current shape. Shift blends the whole head.':
      fidelity?'Choose up to three saved faces. Save your own in Face → Shape.':'Blending requires another face preset.'))
    panel.append(blend)
    if(h.appliedBlends?.length){
      const rows=h.appliedBlends.map((step,i)=>{
        const regions=Object.keys(step.blend||{}).filter(k=>activeBlend(step.blend[k]))
        const names=regions.map(k=>k==='global'?'Whole head':list.find(m=>m.id===k)?.label||labelFor(k))
        if(step.resetNeck)names.push('Align neck to body')
        if(step.pair&&ctx.s.layers.some(op=>op.pair===step.pair))names.splice(0,names.length,'Head and body')
        if(hasLocal(step))names.push(Object.keys(step.strokes||{}).length?(Object.keys(step.regionEdits||{}).length?'Sculpt and transform':'Sculpt'):'Transform')
        const remove=()=>{
          const linked=step.pair&&ctx.s.layers.findIndex(op=>op.pair===step.pair)
          if(Number.isInteger(linked)&&linked>=0)return ctx.changeLayers(list=>list.splice(linked,1))
          ctx.edit(s=>removeBlendStep(s.head,i),'commit',{panel:true})
        }
        return div('split',span('hint',(i+1)+' · '+(names.join(' · ')||'Edit')),
          tool('Trash2','Remove face edit '+(i+1),remove))
      })
      panel.append(section(ctx,'Applied edits · '+rows.length,rows,true))
    }
    panel.append(creatorHead(),manipulators())
    return panel
  }
  if(!selected)return panel
  const id=selected.id,limits=!sculpt&&(head.transformInfo(ctx.s.head,id)||selected.limits)
  const delta=(s=ctx.s)=>sculpt?readStroke(s.head,id):head.transformInfo(s.head,id)||s.head.transforms[id]
  const get=field=>(sculpt?delta():delta()?.[field])||[0,0,0]
  if(sculpt){
    const pinned=ctx.s.head.pins.includes(id)
    upper.append(div('split',pressed(button(pinned?'Unpin':'Pin point',()=>ctx.toggleMarkerPin(id),pinned?'PinOff':'Pin','secondary small'),pinned),
      button('Remove',()=>ctx.changeLandmark(selected.vertex,false),'Trash2','secondary small')))
  }else{
    upper.append(toggle('Limit transforms',ctx.s.head.bounds!==false,v=>set('bounds',v)))
  }
  for(const field of sculpt?['translation']:['translation','rotation']){
    const rot=field==='rotation'
    const controls=(rot?axes:dimensions).map((label,i)=>{
      const [min,max]=ctx.markerLimits(selected,field,i)
      const read=()=>get(field)[i]||0
      const write=(v,p)=>ctx.edit(s=>{
        const vec=[...get(field)];vec[i]=v
        ctx.setMarker(s,selected,field,vec)
      },p)
      return slider(ctx,{label,min,max,step:.1,unit:rot?'°':'mm'},read,write,{readonly:max-min<.001,saved:s=>(sculpt?delta(s):delta(s)?.[field])?.[i]??0,continuous:true,places:2,ends:!sculpt&&max-min>.001})
    })
    panel.append(section(ctx,rot?'Rotate':'Position',controls,true))
  }
  if(!sculpt){
    const bounded=ctx.s.head.bounds!==false
    panel.append(div('pad',slider(ctx,{label:'Scale',unit:'×',min:bounded?limits.minScale:.5,max:bounded?limits.maxScale:1.65,step:.01},()=>delta()?.scale??1,(v,p)=>ctx.edit(s=>ctx.setMarker(s,selected,'scale',v),p),{saved:s=>delta(s)?.scale??1})))
  }else{
    const pins=ctx.s.head.pins.length
    panel.append(section(ctx,pins?'Weighted pins · '+pins:'Creator sculpt',[
      info(pins?'Pinned neighbours use the Humanoit solver. Unpin all points to resume Creator sculpting.':'Each drag edits the current face. Solver settings apply to your next drag.'),
      component(ctx,{id:'regularization',label:'Smoothing',min:.00001,max:1,step:.00001,default:.03},shape,{places:5}),
      component(ctx,{id:'threshold',label:'PCA threshold',min:.1,max:10,step:.1,default:3},shape),
      toggle('Stabilize neighbours',ctx.s.head.stabilize!==false,v=>set('stabilize',v)),
      ...(pins?[button('Unpin all points',()=>set('pins',[]),'PinOff','secondary small')]:[])
    ],true))
  }
  panel.append(creatorHead(),manipulators(),div('pad',button('Reset selection',()=>ctx.edit(s=>{
    const saved=ctx.origin.state.head
    const ids=s.head.symmetry?[id,selected.mirror]:[id]
    if(sculpt){
      resetStroke(s.head,selected)
      restoreKeys(s.head.edits,saved.edits,ids)
      for(const [key,stroke] of Object.entries(saved.strokes??{})){
        if(ids.includes(stroke.id)||ids.includes(stroke.mirror))(s.head.strokes??={})[key]=structuredClone(stroke)
      }
    }else for(const key of ['transforms','regionEdits']){
      if(s.head[key]||saved[key])restoreKeys(s.head[key]??={},saved[key],ids)
    }
  },'commit',{panel:true}),'RotateCcw','secondary fill')))
  return panel
}
