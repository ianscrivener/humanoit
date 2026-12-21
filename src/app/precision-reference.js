import {button,choose,div,info,readFile,section,slider,titleRow,toggle} from './ui.js'
import {faceAngles,facePlacement,photoRotation} from './reference-data.js'
import {faceDocument} from '../precision/document.js'

export function referenceFitDocument(ctx){
  const doc=faceDocument(ctx.s.head,ctx.s.look,ctx.s.name)
  // The regular body solve has already seated the neck before applying the
  // face. Solving with head:null here would discard that neck adjustment.
  const rest=ctx.model.restBodyPositions
  if(rest)doc.restPositions=rest.slice()
  else{
    // Imported bodies can have a separate evaluator without a pre-face
    // buffer. Restore shared pose buffers after reading their base surface.
    try{doc.restPositions=ctx.fitIdentity(false,{...ctx.s,head:null}).restPositions.slice()}
    finally{ctx.draw()}
  }
  return doc
}

async function fitMesh(ctx){
  const file=await readFile('.glb,.obj')
  if(!file)return
  try{
    const {fitDialog}=await import('../precision/solve/panel.js')
    const doc=referenceFitDocument(ctx)
    fitDialog(file,doc,ctx.body.head.direct,result=>{
      ctx.edit(s=>s.head=result,'commit',{panel:true})
      ctx.notify('Applied face fit. Undo restores the previous shape.')
    })
  }catch(e){ctx.error(e)}
}
export function referencePanel(ctx,ui){
  const board=ctx.dom.references,angle=board.faceAngle||ui.angle,pair=board.facePair(angle)
  const image=pair.item()
  const orient=v=>{
    ui.angle=v
    if(board.active)board.showFaces(v)
    else{ctx.crop='head';ctx.view.focus('head',v.toLowerCase(),false)}
  }
  const chooseImage=async()=>{
    const file=await readFile('image/png,image/jpeg,image/webp')
    if(!file)return
    ui.showPhoto=true
    orient(angle)
    await pair.asset.add(file)
  }
  const top=div('pad stack',titleRow('Face photos'),
    button('Compare front and profile',()=>board.showFaces(),'Columns2','secondary fill'),
    info('Use Split or Overlay in the preview while editing. Photos and alignment save with the project.'),
    choose('Reference angle',faceAngles,angle,v=>{orient(v);ctx.panel(true)}),
    button(image?'Replace image':'Choose image',chooseImage,'Image','secondary fill'))
  const out=[top]
  if(image){
    const edit=(write,phase='commit')=>{
      ctx.edit(s=>write(s.attachments[pair.key]),phase,{scene:false})
      if(board.active)ctx.stage.render()
    }
    const controls=[
      ['height',{label:'Height',min:10,max:2400,step:.5,unit:'mm'}],
      ['x',{label:'Horizontal',min:-800,max:800,step:.5,unit:'mm'}],
      ['y',{label:'Vertical',min:-800,max:800,step:.5,unit:'mm'}],
      ['rotation',{label:'Rotation',unit:'°',...photoRotation}]
    ]
    out.push(section(ctx,'Image alignment',[
      button('Auto Align',async()=>{await board.showFaces(angle);await board.runFit(pair)},'Scan','primary fill','Fit this face reference in the preview'),
      ...controls.map(([key,control])=>{
        const factor=control.unit==='mm'?1000:1
        return slider(ctx,control,()=>factor*(pair.item()?.[key]??0),
          (v,phase)=>edit(item=>item[key]=v/factor,phase),{saved:s=>factor*(s.attachments[pair.key]?.[key]??facePlacement()[key])})
      }),
      div('precision-actions',
        button('Center',()=>edit(item=>{item.x=item.y=0}),'Focus','secondary'),
        button('Reset',()=>edit(item=>{
          const defaults=facePlacement(),saved=ctx.origin.state.attachments[pair.key]
          for(const k of Object.keys(defaults))item[k]=saved?.[k]??defaults[k]
        }),'RotateCcw','secondary')),
      button('Remove image',()=>ctx.edit(s=>delete s.attachments[pair.key],'commit',{scene:false,panel:true}),'Trash2','secondary fill')
    ],true))
    out.push(section(ctx,'Single viewport',[
      toggle('Show reference',!!ui.showPhoto,v=>{ui.showPhoto=v;ctx.guides.paint()}),
      slider(ctx,{label:'Opacity',min:0,max:100,step:1,unit:'%'},()=>ui.photoOpacity,v=>{ui.photoOpacity=v;ctx.guides.paint()}),
      info('Close comparisons to drag points directly on the model. Use the matching camera angle to see its photo.')
    ],true))
  }
  const fit=button('Fit from GLB or OBJ',()=>fitMesh(ctx),'ScanFace','secondary fill')
  fit.disabled=ctx.s.head.preset.startsWith('dna:')
  const controls=[fit,info(fit.disabled?'Slider fitting requires a built-in identity.':'Mark the eye corners, nose and chin on a head mesh. Review the fit before applying.')]
  if(ctx.s.look.faceFidelity===true)controls.push(
    button('Fit a head scan',()=>ctx.customMesh(null,false,'head'),'ScanLine','secondary fill'),
    info('Use 3D landmarks and camera contours to fit a new identity on this body.'),
    button('Match a template',()=>ctx.conformMesh(),'Scan','secondary fill'),
    info('Use matching topology to fit the head or replace individual eyes and teeth.'))
  out.push(section(ctx,'3D reference',controls,true))
  return out
}
export function photoGuide(ctx,center,px){
  const ui=ctx.precision
  if(!ui?.showPhoto)return ''
  const pair=ctx.dom.references.facePair(ctx.view.name()),image=pair?.item()
  const img=pair?.layer.querySelector('img')
  if(!image||!img?.naturalHeight)return ''
  const h=px*1000*image.height,w=h*img.naturalWidth/img.naturalHeight
  const x=center[0]+px*1000*image.x,y=center[1]-px*1000*image.y
  return '<image href="'+img.src+'" opacity="'+ui.photoOpacity/100+'" x="'+(-w/2)+'" y="'+(-h/2)+'" width="'+w+'" height="'+h+'" transform="translate('+x+' '+y+') rotate('+(image.rotation??0)+') scale('+(image.flip?-1:1)+' 1)"/>'
}
