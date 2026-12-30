import {groomMismatch,recordGroomEdit} from '../portrait/fiber-recipe.js'
import {Color} from 'three'
import {crownControls,smileControls,enamelControls,plaqueControl,oralControls,dentalPresets,setDentalPreset} from '../head/dental-identity.js'
import {dentalDefaults,oralDefaults} from '../portrait/head-properties.js'
import {selectedPreset,faceSettings,allPresets,allExpressionPresets} from '../head/catalog.js'
import {faceSelect} from '../app/face-select.js'
import {names} from '../app/studio-presets.js'
import {eyePlayback} from '../app/eye-playback.js'
import {gazePad,setGaze} from '../app/gaze.js'
import '../app/nixie/widgets.css'
import {bindColors} from '../app/nixie/color.js'
import {stepper} from '../app/nixie/stepper.js'
import {handle} from '../app/nixie/panels.js'
import {navigation} from '../app/nixie/navigation.js'
import {accents} from '../portrait/accents.js'
import './studio.css'
import {download,button,tool,h,div,span,select,clamp,pressed,attr,$} from '../app/ui.js'
import {faceBalance} from './balance/panel.js'
import {createViewport} from './viewport.js'
import {knownEngine} from '../app/studio-presets.js'
import {faceDocument,faceJSON,readFaceFile,openFaceDocument,parseFace,sharedKey,draftKey} from './document.js'
import {groups,curves,definition,locationName,newPoints} from './features.js'
import {appearanceControls} from '../portrait/complexion.js'
import {maxPoints} from '../head/precision.js'
import {anatomyPanel,chooseRegion} from './anatomy-panel.js'

const playback=eyePlayback(()=>stage.canvas,sample=>{
  if(!stage||frame&&sample)return
  if(stage.animateEyes(sample))stage.render()
})
const params=new URLSearchParams(location.search)
const format=x=>+x.toFixed(2)
const root=$('#app')
const host=div('viewport'),overlay=div('overlay'),panel=div('controls'),context=div('context'),tools=div('tools')
const title=attr(h('input','name'),{'aria-label':'Face name',maxlength:100})
const preview=div('preview'),status=attr(div('status'),{role:'status'})
let timeout
function notify(message){status.textContent=message;clearTimeout(timeout);timeout=setTimeout(()=>status.textContent='',3800)}
const initialPhoto=()=>({url:'',x:0,y:0,scale:1,angle:0,opacity:.5})
const photos=[initialPhoto(),initialPhoto()]
const img=h('img','reference')
img.alt=''
const slot=()=>photos[Math.abs(view.yaw)>.9?1:0]
let gizmo,stage,head,view,doc,tab='Points',group='Eyes',active=3896,mirror=true,visible=true,add=false,clay=false,expression='',align=false,drag,baseline=false
let balance,proposal
let undo=[],redo=[],previous,lastDocument,frame=0,dirty=true
let keepDraft=false
const layer=()=>doc.head.precision
const pair=id=>head.mirrorVertex(id)
const value=id=>layer().points[id]??[0,0,0,definition.get(id)?.r??definition.get(pair(id))?.r??22]
function write(id,v){
  const other=pair(id),same=other===id
  const p=layer().points
  if(Object.keys(p).length+Number(!p[id])+Number(mirror&&!same&&!p[other])>maxPoints){notify('Point limit reached');return}
  const [x,y,z,r]=v.map(format)
  p[id]=[mirror&&same?0:x,y,z,r]
  if(mirror&&!same)p[other]=[-x,y,z,r]
}
function forget(){
  delete layer().points[active]
  if(mirror)delete layer().points[pair(active)]
  if(!definition.has(active)&&!definition.has(pair(active)))active=groups[group][0][0]
}
function checkpoint(){
  if(doc===lastDocument&&doc.look.faceFidelity===true&&!doc.look.fiberRecipe)
    recordGroomEdit(doc,JSON.parse(previous),stage.data)
  lastDocument=doc
  const next=JSON.stringify(doc)
  if(next!==previous){
    if(previous){undo.push(previous);if(undo.length>80)undo.shift()}
    redo=[];previous=next
    if(!keepDraft)localStorage.setItem(draftKey,next)
  }
  $('#undo').disabled=!undo.length;$('#redo').disabled=!redo.length
}
function travel(back){
  const list=back?undo:redo
  if(!list.length)return
  ;(back?redo:undo).push(previous)
  previous=list.pop();doc=JSON.parse(previous);header()
  if(!keepDraft)localStorage.setItem(draftKey,previous)
  update()
}
function update(){checkpoint();title.value=doc.name;inspector();paint()}
function paint(shape=true){
  dirty||=shape
  if(frame)return
  frame=requestAnimationFrame(()=>{
    frame=0
    if(dirty)stage.fit(proposal?{...doc,head:proposal}:baseline?{...doc,head:{...doc.head,precision:null,anatomy:null,wrap:undefined}}:doc,expression,clay)
    dirty=false
    stage.render()
    gizmo.update()
    draw()
    if(tab==='Measure')drawMeasures()
  })
}
function draw(){
  const {height,yaw,x,y}=view
  const px=host.clientHeight/height
  const photo=slot()
  img.hidden=!photo.url
  if(photo.url){
    if(img.src!==photo.url)img.src=photo.url
    img.style.width=photo.scale*px+'px'
    img.style.opacity=photo.opacity
    img.style.transform='translate(-50%,-50%) translate('+((photo.x+x)*px)+'px,'+((photo.y-y)*px)+'px) rotate('+photo.angle+'deg)'
  }
  overlay.replaceChildren()
  if(tab==='Shape'&&balance.active&&!baseline){
    balance.refresh()
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.innerHTML=balance.overlay(stage.project,stage.positions)
    overlay.append(svg)
  }
  host.classList.toggle('pick',add||align)
  if(!visible||baseline||tab!=='Points')return
  const ids=new Set()
  const project=id=>stage.project(id)
  const show=id=>Math.abs(yaw)<.68||id===pair(id)||id===active||
    (yaw>0?definition.has(id):definition.has(pair(id)))
  for(const [id] of groups[group])for(const v of [id,pair(id)])if(show(v))ids.add(v)
  for(const key of Object.keys(layer().points))if(!definition.has(+key)&&!definition.has(pair(+key)))ids.add(+key)
  ids.add(active)
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  for(const row of curves[group])for(const side of [0,1]){
    const path=document.createElementNS(svg.namespaceURI,'polyline')
    const line=row.map(v=>side?pair(v):v)
    if(!line.every(v=>ids.has(v)))continue
    path.setAttribute('points',line.map(v=>project(v).join(',')).join(' '))
    svg.append(path)
  }
  overlay.append(svg)
  const [cx,cy]=project(active),r=value(active)[3]*px
  const ring=div('radius')
  Object.assign(ring.style,{left:cx+'px',top:cy+'px',width:r*2+'px',height:r*2+'px'})
  overlay.append(ring)
  for(const id of ids){
    const [u,v]=project(id),point=layer().points[id]
    const dot=div('point'+(point?point.slice(0,3).some(Boolean)?' changed':' fixed':'')+(id===active?' selected':''))
    dot.dataset.vertex=id;dot.title=locationName(head,id)
    dot.style.left=u+'px';dot.style.top=v+'px';overlay.append(dot)
  }
}
function line(label,get,set,min,max,step=1,unit='',id=''){
  function finish(){
    if(tab==='Shape'&&balance.auto&&previous&&id){
      if(balance.follow(JSON.parse(previous).head,id)){
        for(const field of panel.querySelectorAll('.field'))field.sync?.()
        paint()
      }
    }
    checkpoint()
  }
  const slider=attr(h('input'),{type:'range',min,max,step,'aria-label':label})
  const number=attr(h('input'),{type:'number',min,max,step:'any','aria-label':label+' value'})
  const field=stepper(slider,number,span('u',unit),label,d=>{
    slider.value=+slider.value+d*step
    input(slider);finish()
  })
  number.onfocus=()=>number.select()
  slider.className='track'
  const sync=()=>{
    slider.value=get();number.value=format(+get())
    field.style.setProperty('--amount',(max===min?50:100*(slider.value-min)/(max-min))+'%')
  }
  sync()
  const input=(el)=>{if(id.startsWith('point')){visible=true;baseline=false}set(clamp(+el.value,min,max));sync();paint()}
  slider.oninput=()=>input(slider)
  slider.onchange=finish
  number.onchange=()=>{input(number);finish()}
  number.onkeydown=e=>{if(e.key==='Enter')number.blur()}
  const row=div('field',div('row',span('',label),field))
  row.sync=sync
  if(id)row.dataset.control=id
  return row
}
const caption=t=>h('h3','',t)
function pointPanel(){
  const features=div('groups')
  for(const name of Object.keys(groups))features.append(pressed(button(name,()=>{
    group=name;active=groups[name][0][0];visible=true;baseline=false;inspector();paint(false)
  }),name===group))
  const options=[...new Set([...groups[group].flatMap(([v])=>[v,pair(v)]),...Object.keys(layer().points).map(Number),active])]
  const pick=select('Point',options.map(i=>[i,locationName(head,i)]),active,id=>{active=+id;visible=true;baseline=false;inspector();paint()})
  const actions=div('actions',
    pressed(button('Mirror',()=>{mirror=!mirror;inspector()},'FlipHorizontal2'),mirror),
    button('Pin',()=>{visible=true;write(active,[0,0,0,value(active)[3]]);update()},'Pin'),
    button('Clear',()=>{forget();update()},'RotateCcw'))
  panel.append(caption('Feature'),features,caption('Control point'),pick,actions)
  for(const [i,label] of ['Horizontal','Vertical','Depth','Radius'].entries()){
    panel.append(line(label,()=>value(active)[i],v=>{const p=value(active).slice();p[i]=v;write(active,p)},i===3?4:-20,i===3?90:20,i===3?1:.05,'mm','point'+i))
  }
  panel.append(div('hint','Drag a dot to reshape the face. Shift-drag changes depth. Pin holds a point at its original position. Clear removes its constraint.'),
    caption('Detail layer · '+Object.keys(layer().points).length+' / '+maxPoints+' points'),
    line('Strength',()=>100*layer().strength,x=>layer().strength=x/100,0,100,1,'%'),
    button('Clear layer',()=>{layer().points={};active=groups[group][0][0];update()},'Trash2','wide'))
}
function drawMeasures(){
  panel.replaceChildren(caption('Distances · mm'))
  for(const m of stage.measure())panel.append(div('metric',m.label,span('',m.value.toFixed(2))))
  panel.append(div('hint','These distances follow the current expression. Switch to Neutral for identity measurements.'))
}
// A dental tool can temporarily take over the global preview. Keep the
// user's original preview outside the face document and its undo history.
let dentalReturn
function previewDental(pose){
  if(doc.look.faceFidelity===true)dentalReturn??=expression
  expression=pose
  refreshPreview()
}
function inspector(){
  let inDental=false
  balance?.cancel()
  panel.replaceChildren()
  for(const b of context.children)pressed(b,b.textContent===tab)
  if(tab==='Shape')panel.append(balance.root)
  if(tab==='Points')pointPanel()
  function eyeTools(side){
    const target=gazePad(()=>doc.head.expression,(x,y,phase)=>{
      if(expression){expression='';refreshPreview()}
      setGaze(doc.head,x,y)
      if(phase!=='drag')checkpoint()
      paint()
    })
    const label=side==='Both'?'Frame eyes':'Frame '+side.toLowerCase()+' eye'
    panel.append(target.root,playback.control,button(label,()=>frameEyes(side),'Focus','wide'))
  }
  function dentalTools(enter=false){
    inDental=true
    if(enter){previewDental('smile');frameMouth();return}
    const model=doc.head
    const previewBar=div('groups')
    const selectPose=pose=>{
      previewDental(pose)
      for(const b of previewBar.children)pressed(b,b.dataset.pose===pose)
      paint()
    }
    for(const [name,pose] of [['Inspect','teeth'],['Smile','smile'],['Laugh','laugh']]){
      const b=pressed(button(name,()=>selectPose(pose)),expression===pose)
      b.dataset.pose=pose;previewBar.append(b)
    }
    const adjust=(c,read,write)=>line(c.label,()=>read()?.[c.id]??0,v=>write(c.step===1?Math.round(v):v),
      c.min,c.max,c.step,'','dental-'+c.id)
    const smileField=c=>adjust(c,()=>model.smileStyle,v=>{
      if(!['smile','laugh'].includes(expression))selectPose('smile')
      ;(model.smileStyle??={})[c.id]=v
    })
    const toothField=c=>adjust(c,()=>model.teeth,v=>{
      const teeth=model.teeth??={}
      if(c.id==='variation')delete teeth.variant
      teeth[c.id]=v
    })
    const fidelity=doc.look.faceFidelity===true
    const material=()=>({...dentalDefaults,...(fidelity?oralDefaults:{}),...doc.look.creatorDental})
    function set(key,value){doc.look.creatorDental={...material(),[key]:value}}
    function tint(key,label){
      const input=attr(h('input'),{type:'color','aria-label':label})
      input.value='#'+new Color(...material()[key]).getHexString()
      input.oninput=()=>{set(key,[...new Color(input.value).toArray(),1]);paint()}
      input.onchange=checkpoint
      return div('row colour',label,input,tool('RotateCcw','Reset '+label.toLowerCase(),()=>{set(key,[1,1,1,1]);update()}))
    }
    const more=h('details','dental',h('summary','','Smile style'),...smileControls.slice(1).map(smileField),
      button('Reset smile style',()=>{delete model.smileStyle;update()},'RotateCcw','wide'))
    panel.append(caption('Preview'),previewBar,
      div('actions',button('Frame mouth',frameMouth,'Focus'),button('As edited',()=>selectPose(''))),
      smileField(smileControls[0]),more,caption('Teeth and gums'),
      ...enamelControls.map(c=>adjust(c,material,v=>set(c.id,v))),
      div('hint','Whiteness runs from ivory to bright. Gum tone runs from red to pink.'),
      tint('TeethColor','Teeth color'),tint('GumColor','Gum color'),tint('PlaqueColor','Plaque color'),
      ...[plaqueControl,...(fidelity?oralControls:[])].map(c=>adjust(c,material,v=>set(c.id,v))),
      ...(fidelity?[tint('TongueColor','Tongue tint')]:[]),
      caption('Dental identity'),div('groups',Object.keys(dentalPresets).map(name=>
        button(name,()=>{setDentalPreset(model,name);update()}))),
      ...crownControls.map(toothField),...head.teethControls.filter(c=>['spacing','length','canine','variation'].includes(c.id)).map(toothField),
      button('Reset dental identity',()=>{setDentalPreset(model,'Natural');update()},'RotateCcw','wide'))
  }
  function jawTools(dental=false){
    if(dental){
      const fold=h('details','dental')
      fold.append(h('summary','','Bite and teeth'),div('hint','These affect both sides. Choose Teeth above to see the dental arches.'))
      for(const c of [{id:'jawOpen',label:'Jaw open',min:0,max:1,step:.001,default:0},...head.teethControls]){
        const model=doc.head
        fold.append(line(c.label,()=>model.teeth?.[c.id]??c.default,value=>{
          model.teeth??={}
          if(c.id==='variation')delete model.teeth.variant
          model.teeth[c.id]=value
        },c.min,c.max,c.step,'','teeth-'+c.id))
      }
      fold.append(button('Reset teeth',()=>{doc.head.teeth={};update()},'RotateCcw','wide'))
      panel.append(fold);return
    }
    const actions=div('groups')
    for(const [label,pose] of [['As edited',''],['Neutral','neutral'],['Teeth','teeth']]){
      actions.append(pressed(button(label,()=>{expression=pose;refreshPreview();inspector();paint()}),expression===pose))
    }
    panel.append(caption('Preview'),actions)
  }
  if(tab==='Pose'||(tab==='Shape'&&!anatomyPanel(panel,doc.head,line,inspector,update,eyeTools,jawTools,dentalTools))){
    const pose=tab==='Pose',h=doc.head
    if(pose)panel.append(playback.control)
    const list=pose?head.expressions:head.controls
    if(!pose){
      const blend=h.blend?.global
      const choices={...head.presets,...head.nativePresets}
      const source=Object.keys(choices).find(id=>id!==h.preset&&id!=='neutral')
      if(Array.isArray(blend)&&blend.length===1&&blend[0].preset){
        const item=blend[0],separate=(h.blendModes?.global??h.blendMode)==='separate'
        panel.append(caption('Identity blend'),item.recipe?div('hint',item.label):
          faceSelect('Blend source',choices,item.preset,id=>{item.preset=id;update()}),
          line(separate?'Placement':'Blend amount',()=>item.weight*100,v=>item.weight=v/100,0,100,1,'%'))
        if(separate)panel.append(line('Volume',()=>(item.volumeWeight??item.weight)*100,v=>item.volumeWeight=v/100,0,100,1,'%'))
      }else if(!blend&&source)panel.append(button('Blend another face',()=>{h.blend??={};h.blend.global=[{preset:source,weight:0}];update()},'Blend','wide'))
    }
    const field=pose?'expression':'values'
    const values=h[field]??={}
    if(typeof values==='string')h[field]={...allExpressionPresets[values]?.values}
    const defaults=pose?{}:allPresets[h.preset]?.values
    let last=''
    panel.append(button(pose?'Reset expression':'Reset shape sliders',()=>{h[field]={};if(pose)expression='';refreshPreview();update()},'RotateCcw','wide'))
    for(const c of list){
      if(last!==c.group)panel.append(caption(last=c.group))
      panel.append(line(c.label,()=>h[field][c.id]??defaults?.[c.id]??0,v=>{
        if(pose&&expression){expression='';refreshPreview()}
        h[field][c.id]=v
      },c.min,c.max,c.step,'',c.id))
      if(pose&&c.id==='smile')panel.append(line('Smile compression',()=>h.smileCompression??0,v=>h.smileCompression=v,0,100,1,'%'))
    }
  }
  if(tab==='Look'){
    const l=doc.look
    panel.append(caption('Preview body'),select('Preview body',{anchor:'Neutral',asian:names.asian},doc.previewBody??'anchor',v=>{
      if(v==='asian')doc.previewBody=v
      else delete doc.previewBody
      checkpoint();paint()
    }))
    for(const [k,options] of [['hair',['bun','crop','none']],['light',['daylight','nocturne','sand','graphite','softbox']],['lashes',[{id:'none',label:'None'},...head.lashes]]]){
      const target=k==='lashes'?doc.head:l
      panel.append(caption(k),select(k,options,target[k]??'default',v=>{target[k]=v;checkpoint();paint()}))
    }
    if(l.faceFidelity===true)panel.append(line('Groom seed',()=>l.fiberSeed??0,v=>l.fiberSeed=Math.round(v),0,65535))
    let last=''
    panel.append(caption('Preview lighting'),
      line('Diffuse spread',()=>l.portraitScatter,v=>l.portraitScatter=v,0,100),
      line('Contrast',()=>l.portraitContrast,v=>l.portraitContrast=v,0,100),
      line('Key angle',()=>l.portraitAngle,v=>l.portraitAngle=v,-90,90,1,'°'))
    for(const c of [{id:'skin',label:'Skin',type:'color',group:'Skin'},{id:'hairColor',label:'Hair',type:'color',group:'Skin'},...appearanceControls,...accents.map(c=>({...c,group:"Makeup"}))]){
      if(c.group==='Nails'||c.id==='lipWetness'&&l.faceFidelity!==true)continue
      if(last!==c.group)panel.append(caption(last=c.group))
      if(c.type==='color'){
        const input=attr(h('input'),{type:'color','aria-label':c.label})
        input.value=l[c.id];input.oninput=()=>{l[c.id]=input.value;paint()};input.onchange=checkpoint
        panel.append(div('row colour',c.label,input))
      }else panel.append(line(c.label,()=>l[c.id],v=>l[c.id]=v,c.min??0,c.max??100))
    }
  }
  if(tab==='Measure')drawMeasures()
  if(tab==='Photo'){
    panel.append(caption('3D reference'),button('Fit from GLB or OBJ',()=>file('.glb,.obj',async f=>{
      const {fitDialog}=await import('./solve/panel.js')
      fitDialog(f,structuredClone(doc),head.direct,result=>{
        doc.head=result;expression='';baseline=align=add=false
        header();update();notify('Applied surface fit. Undo restores your previous shape.')
      })
    }),'ScanFace','wide'),div('hint','Fit editable shape sliders to a local head mesh. Keep the current expression and appearance.'))
    const p=slot()
    panel.append(caption(p===photos[0]?'Front reference':'Profile reference'),
      button('Choose image',()=>file('image/*',async f=>{
        if(p.url.startsWith('blob:'))URL.revokeObjectURL(p.url)
        Object.assign(p,initialPhoto(),{url:URL.createObjectURL(f),scale:view.height*.85})
        align=true;inspector();paint(false)
      }),'Image','wide'),
      div('hint','Use separate front and profile references. Switch views above the portrait. Images stay in this tab.'))
    if(p.url)panel.append(pressed(button('Align image',()=>{align=!align;inspector();paint(false)},'Move','wide'),align),
      div('hint','While aligning, drag to position and scroll to scale. Drag the gizmo to orbit.'),
      line('Opacity',()=>p.opacity*100,x=>p.opacity=x/100,0,100,1,'%'),
      line('Image width',()=>p.scale,x=>p.scale=x,10,8000,.5,'mm'),
      line('Rotation',()=>p.angle,x=>p.angle=x,-180,180,.1,'°'),
      button('Remove image',()=>{if(p.url.startsWith('blob:'))URL.revokeObjectURL(p.url);Object.assign(p,initialPhoto());align=false;inspector();paint(false)},'Trash2','wide'))
    panel.append(caption('Camera'),line('Horizontal turn',()=>view.yaw*180/Math.PI,x=>view.yaw=x*Math.PI/180,-100,100,.1,'°'),
      line('Vertical tilt',()=>view.pitch*180/Math.PI,x=>view.pitch=x*Math.PI/180,-45,45,.1,'°'),
      line('Roll',()=>view.roll*180/Math.PI,x=>view.roll=x*Math.PI/180,-45,45,.1,'°'))
  }
  if(!inDental&&dentalReturn!==undefined){
    expression=dentalReturn
    dentalReturn=undefined
    refreshPreview()
    paint()
  }
  bindColors(panel)
  tools.replaceChildren(
    playback.quick,
    pressed(tool('Waypoints','Show points',()=>{if(tab!=='Points'){tab='Points';visible=true;align=false}else visible=!visible;inspector();paint(false)}),visible&&tab==='Points'),
    pressed(tool('Plus','Add surface point',()=>{tab='Points';visible=true;align=false;add=!add;inspector();paint(false);if(add)notify('Click the skin to add a point')}),add),
    pressed(tool('Box','Clay shading',()=>{clay=!clay;inspector();paint()}),clay),
    pressed(tool('Layers','Compare without detail layer',()=>{baseline=!baseline;inspector();paint()}),baseline),
    tool('Focus','Fit portrait',()=>orient(view.yaw)))
}
function file(accept,cb){
  const el=attr(h('input'),{type:'file',accept})
  el.onchange=async()=>{try{if(el.files[0])await cb(el.files[0])}catch(e){notify(e.message)}}
  el.click()
}
function save(){localStorage.setItem(sharedKey,JSON.stringify(doc));notify('Saved to Humanoit. Open Face → Precision → Face files.')}
function refreshPreview(){
  preview.replaceChildren(select('Expression preview',[['','As edited'],...Object.entries(head.expressionPresets).map(([k,p])=>[k,p.label])],expression,x=>{dentalReturn=undefined;expression=x;if(tab==='Shape')inspector();paint()}))
}
function frameMouth(){
  Object.assign(view,{yaw:0,pitch:0,roll:0,x:0,y:63,height:Math.max(58,101*host.clientHeight/host.clientWidth)})
  align=false;paint()
}
function frameEyes(side='Both'){
  const x=side==='Left'?-32:side==='Right'?32:0
  const height=Math.max(x?26:45,(x?49:117)*host.clientHeight/host.clientWidth)
  Object.assign(view,{yaw:0,pitch:0,roll:0,x,y:-9,height})
  align=false
  paint(false)
}
function orient(yaw){
  Object.assign(view,{yaw,height:Math.max(275,205*host.clientHeight/host.clientWidth),pitch:0,roll:0,x:0,y:0})
  align=false;inspector();paint(false)
}
function header(){
  const mismatch=groomMismatch(doc.look,stage.data)
  if(mismatch)notify(mismatch+' Rebind in the main editor under Hair → Brows & lashes.')
  const undoBtn=tool('Undo2','Undo',()=>travel(true)),redoBtn=tool('Redo2','Redo',()=>travel(false))
  undoBtn.id='undo';redoBtn.id='redo'
  const open=tool('FileUp','Import face',()=>file('.json',async f=>{
    const data=await readFaceFile(f)
    await head.enableCreator()
    doc=await openFaceDocument(data,head);dentalReturn=undefined;expression='';header();update()
  }))
  const exp=tool('Download','Export face',()=>{
    try{download(faceJSON(doc),doc.name+'.face.json','application/json')}
    catch(e){notify(e.message)}
  })
  const brand=div('brand',attr(h('img'),{src:'./humanoit.png',alt:'',width:24,height:24}),'Humanoit',span('','Face Studio'))
  title.onchange=()=>{doc.name=title.value.trim()||'Untitled face';update()}
  const preset=faceSelect('Base identity',{...head.presets,...head.nativePresets},selectedPreset(doc.head),v=>{
    if(head.presets[v]?.settings||allPresets[doc.head.recipe]?.settings||allPresets[doc.head.preset]?.settings){
      doc.head=faceDocument(faceSettings(v,doc.head)).head
      baseline=add=false
    }else{
      doc.head.preset=v;doc.head.values={}
    }
    update()
  })
  $('#bar').replaceChildren(brand,title,div('spacer'),undoBtn,redoBtn,open,exp,button('Save face',save,'Save','primary'))
  $('#base').replaceChildren(div('base-title',caption('Base identity')),preset)
  refreshPreview()
}
function events(){
  host.oncontextmenu=e=>e.preventDefault()
  host.onpointerdown=e=>{
    if(e.target.closest('button,select,input')||drag)return
    const {left,top}=host.getBoundingClientRect()
    let id=e.target.dataset.vertex
    if(add){
      id=stage.pick(e.clientX-left,e.clientY-top)
      if(id==null)return notify('Choose a point on the face')
      const added=newPoints(head,layer(),+id,mirror)
      if(Object.keys(added).some(i=>!head.canDetail(+i)))return notify('Choose a point on the editable face.')
      if(Object.keys(layer().points).length+Object.keys(added).length>maxPoints)return notify('Point limit reached')
      Object.assign(layer().points,added)
      add=false;baseline=false;active=+id;update()
    }
    if(id!=null){active=+id;inspector()}
    drag={id,x:e.clientX,y:e.clientY,v:value(active).slice(),origin:{...view},photo:{...slot()},depth:e.shiftKey,pan:e.button!==0||(!e.altKey&&e.pointerType!=='touch')}
    host.setPointerCapture(e.pointerId);paint(false)
  }
  host.onpointermove=e=>{
    if(!drag)return
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y,s=view.height/host.clientHeight
    if(drag.id!=null){
      const move=stage.drag(dx,dy,drag.depth)
      write(active,drag.v.map((v,k)=>k===3?v:clamp(v+move[k],-20,20)))
      for(let i=0;i<3;i++)for(const el of panel.querySelectorAll('[data-control="point'+i+'"] input'))el.value=value(active)[i]
    }else if(align){
      slot().x=drag.photo.x+dx*s;slot().y=drag.photo.y+dy*s
    }else if(drag.pan){
      view.x=drag.origin.x+dx*s;view.y=drag.origin.y-dy*s
    }else{
      view.yaw=clamp(drag.origin.yaw-dx*.007,-Math.PI,Math.PI)
      view.pitch=clamp(drag.origin.pitch-dy*.006,-1.4,1.4)
    }
    paint(drag.id!=null)
  }
  host.onlostpointercapture=()=>{if(!drag)return;drag=null;checkpoint();inspector()}
  host.onwheel=e=>{
    e.preventDefault()
    const f=Math.exp(clamp(e.deltaY*.0015,-.3,.3))
    if(align){slot().scale=clamp(slot().scale/f,10,8000);inspector()}
    else{
      const b=host.getBoundingClientRect(),newH=clamp(view.height*f,19,500),delta=(newH-view.height)/b.height
      view.x+=delta*(e.clientX-b.left-b.width*.5);view.y-=delta*(e.clientY-b.top-b.height*.5)
      view.height=newH
    }
    paint(false)
  }
  window.onkeydown=e=>{
    if($('.pg-floating-panel:popover-open'))return
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();travel(!e.shiftKey)}
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();save()}
    if(e.key==='Escape'){align=add=baseline=false;inspector();paint()}
  }
  new ResizeObserver(()=>paint(false)).observe(host)
}
async function boot(){
  stage=await createViewport(host);({head,view}=stage)
  balance=faceBalance({
    rig:head,data:stage.data,current:()=>doc.head,look:()=>doc.look,
    front:()=>orient(0,false),
    paint:()=>paint(false),
    apply:head=>{doc.head=head;update()},
    preview:head=>{proposal=head;paint()}
  })
  doc=faceDocument({preset:'neutral'})
  if(['Shape','Photo'].includes(params.get('tab')))tab=params.get('tab')
  if(params.has('region')){chooseRegion(params.get('region'));tab='Shape'}
  try{
    const raw=params.has('from')?localStorage.getItem('forma.face.entry'):localStorage.getItem(draftKey)
    if(raw){await head.enableCreator();doc=await openFaceDocument(JSON.parse(raw),head)}
    if(params.has('from')){
      doc.look.hair='none'
      keepDraft=knownEngine(JSON.parse(localStorage.getItem(draftKey)))!=='epic'
      if(keepDraft)notify('Draft autosave is off to preserve a face from another engine.')
    }
  }catch(e){
    keepDraft=true
    notify('Could not restore this face. '+e.message+' Draft autosave is off.')
  }
  const bar=h('header');bar.id='bar'
  const base=div('base');base.id='base'
  host.append(img,overlay)
  const angles=div('angles',...Object.entries({Front:0,'¾':.68,Profile:Math.PI/2,Reverse:-Math.PI/2}).map(([k,y])=>button(k,()=>orient(y))))
  // The reference-photo workspace is orthographic to keep overlays registered.
  gizmo=navigation({stage,view:{
    rotate(dx,dy){
      view.yaw=clamp(view.yaw-dx*.009,-Math.PI,Math.PI)
      view.pitch=clamp(view.pitch-dy*.009,-Math.PI/2,Math.PI/2)
      paint(false)
    },
    pan(dx,dy){view.x+=dx*view.height/host.clientHeight;view.y-=dy*view.height/host.clientHeight;paint(false)},
    zoom(f){view.height=clamp(view.height/f,19,500);paint(false)},
    orient(id){
      view.yaw=({left:Math.PI/2,right:-Math.PI/2,back:Math.PI})[id]||0
      view.pitch=id==='top'?-Math.PI/2:id==='bottom'?Math.PI/2:0
      view.roll=0;align=false;inspector();paint(false)
    }
  }})
  const wrap=div('wrap',host,angles,tools,preview,status,gizmo.root,div('instructions','Drag to pan  ·  Drag gizmo to orbit  ·  Scroll to zoom'))
  const side=h('aside','',base,context,panel)
  root.replaceChildren(bar,wrap,handle(root,side,false,'face'),side)
  for(const t of ['Points','Shape','Look','Pose','Photo','Measure'])context.append(button(t,()=>{
    if(['Points','Measure','Photo'].includes(t))playback.set('off')
    tab=t;align=add=false;visible=true;inspector();panel.scrollTop=0;paint(false)
  }))
  if(params.has('from'))history.replaceState(null,'',location.pathname)
  events();header();orient(0);update()
  if(params.get('region')==='Eyes')frameEyes()
  if(params.get('region')==='Dental'){previewDental('smile');inspector();frameMouth()}
  if(tab==='Shape'&&params.get('balance')==='guides'){
    orient(0,false)
    balance.open()
  }
  playback.set(params.get('motion'))
  if(import.meta.env.DEV)window.faceStudio={stage,get document(){return structuredClone(doc)},load(x){doc=parseFace(x,head);header();update()},orient}
}
boot().catch(e=>{root.textContent=e.message;console.error(e)})
