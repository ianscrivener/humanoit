import {attr,button,choose,div,h,info,select,span} from '../app/ui.js'
import {bandHeightFloor,accessoryFormat,back,blankAccessory} from '../content/accessories.js'
import {browserAccessories} from '../content/accessory-library.js'
import {digitLabel,digitNames} from '../extremities/measure.js'
import {jewelryPattern} from './jewelry-design.js'

// Unroll the entire circumference. Both edges meet behind the wearer.
function draw(canvas,design,draft,width){
  const g=canvas.getContext('2d')
  g.setTransform(canvas.width/(2*back),0,0,-canvas.height/168,canvas.width/2,canvas.height/2)
  g.fillStyle='#202126'
  g.fillRect(-back,-84,2*back,168)
  if(draft){
    for(let x=-260;x<=260;x+=10){
      g.fillStyle=x?'#383a42':'#696c76'
      g.fillRect(x,-84,.6,168)
    }
    for(let y=-80;y<=80;y+=10){
      g.fillStyle=y?'#383a42':'#696c76'
      g.fillRect(-back,y,2*back,.6)
    }
  }
  function stroke(points,size,closed,color=design.finish.color){
    g.beginPath()
    for(const [x,y] of points)g.lineTo(x,y)
    if(closed)g.closePath()
    for(const [weight,tint] of [[size+1,'#111215'],[size,color],[size*.38,'#ffffff55']]){
      g.lineWidth=weight
      g.strokeStyle=tint
      g.stroke()
    }
  }
  jewelryPattern(design,(points,size,closed)=>stroke(points,size,closed))
  if(draft?.length){
    stroke(draft,width,false,'#84caff')
    for(const [x,y] of draft){
      g.fillStyle='#84caff'
      g.fillRect(x-2,y-2,4,4)
    }
  }
}

export function accessoryThumbnail(design){
  const canvas=h('canvas')
  canvas.width=Math.round(2*back)
  canvas.height=168
  draw(canvas,design)
  return attr(h('img','accessory-pattern'),{src:canvas.toDataURL(),alt:''})
}

export function accessoryEditor(ctx,item){
  const {main,close,dialog}=ctx.modal(item?'Save accessory variation':'New accessory',{cls:'accessory-editor'})
  const library=browserAccessories()
  const local=library.list().flatMap(row=>row.pack?[row.pack]:[])
  const input=(label,attrs)=>attr(h('input'),{'aria-label':label,...attrs})
  const text=(label,value)=>input(label,{type:'text',maxlength:64,value})
  const number=(label,min,max,value,step=1)=>input(label,{type:'number',min,max,step,value})
  const field=(label,control)=>h('label','',span('',label),control)
  const base=item?.accessory.design??blankAccessory().design
  const name=text('Design name',item?item.name.slice(0,54)+' variation':base.name)
  const title=text('Package name','My accessories')
  let destination,side=item?.side??base.side,target=item?item.digit??'ankle':base.digit
  const packs=select('Destination package',[['','New package'],...local.map(p=>[p.id,p.title+' · v'+p.version])],'',id=>{
    destination=local.find(p=>p.id===id)
    title.disabled=!!destination
    title.value=destination?.title??'My accessories'
  })
  const targets=[['ankle','Ankle'],...['Hands','Feet'].flatMap(area=>digitNames(area).map(d=>[d,digitLabel(area,d)]))]
  const placement=select('Placement',targets,target,v=>target=v)
  const sides=select('Side',[['left','Left'],['right','Right'],['both','Both']],side,v=>side=v)
  const finish=item?.regions.whole.material??base.finish
  const fit=item?.regions.whole.fit??base.fit
  const color=input('Metal tint',{type:'color',value:finish.color})
  const thickness=number('Thickness',.5,4,fit.thickness,.05)
  const roundness=number('Roundness',0,100,fit.roundness)
  const width=number('Stroke width',1,80,12,.1)
  const canvas=attr(h('canvas'),{width:Math.round(4*back),height:336,'aria-label':'Unrolled accessory pattern'})
  const status=attr(info(''),{role:'status'})
  const bands=structuredClone(base.bands),paths=structuredClone(base.paths)
  const history=[...bands.map(()=>bands),...paths.map(()=>paths)]
  const draft=[]
  let mode='path'
  const designId=crypto.randomUUID()
  function design(){
    const changedTarget=(target==='ankle')!==!base.digit
    return {id:designId,name:name.value,side,...target!=='ankle'&&{digit:target},bands,paths,
      gauge:base.gauge,...base.fitSpan&&!changedTarget&&{fitSpan:base.fitSpan},
      fit:{...fit,height:Math.max(bandHeightFloor(target),fit.height),clearance:changedTarget?(target==='ankle'?.7:.2):fit.clearance,
        thickness:thickness.valueAsNumber,roundness:roundness.valueAsNumber},
      finish:{color:color.value,metalness:finish.metalness,roughness:finish.roughness}}
  }
  const tool=choose('Drawing tool',[['path','Path'],['band','Band']],mode,value=>{
    mode=value
    for(const b of tool.children)b.setAttribute('aria-pressed',String(b.dataset.id===mode))
    render()
  })
  function finishPath(closed){
    paths.push({points:draft.splice(0),width:width.valueAsNumber,closed})
    history.push(paths)
    render()
  }
  const end=button('End path',()=>finishPath(false),'','secondary small')
  const loop=button('Close loop',()=>finishPath(true),'','secondary small')
  const undo=button('Undo',()=>{
    if(draft.length)draft.pop()
    else history.pop()?.pop()
    render()
  },'Undo2','secondary small')
  function render(){
    draw(canvas,design(),draft,width.valueAsNumber||1)
    end.disabled=draft.length<2||!width.checkValidity()||!width.value
    loop.disabled=end.disabled||draft.length<3
    undo.disabled=!draft.length&&!history.length
    tool.lastChild.disabled=!!draft.length
    status.textContent=mode==='path'?'Click points on the grid, then end the path or close a loop. The center faces forward.':
      'Click a height to add a band around the full circumference.'
  }
  canvas.onclick=event=>{
    if(!width.value||!width.reportValidity())return
    const rect=canvas.getBoundingClientRect()
    const x=Math.round(((event.clientX-rect.left)/rect.width-.5)*2*back/5)*5
    const y=Math.round((.5-(event.clientY-rect.top)/rect.height)*168/5)*5
    if(mode==='band'){
      if(Math.abs(y)+width.valueAsNumber/2>76){status.textContent='Move closer to the center or reduce stroke width.';return}
      bands.push({y,width:width.valueAsNumber})
      history.push(bands)
    }else{
      const point=[Math.max(-back,Math.min(back,x)),Math.max(-75,Math.min(75,y))]
      if(draft.length>=3&&draft[0].every((n,i)=>n===point[i]))return finishPath(true)
      if(draft.at(-1)?.every((n,i)=>n===point[i]))return
      draft.push(point)
    }
    render()
  }
  color.oninput=width.oninput=render
  const save=button('Save to library',()=>{
    try{
      if(draft.length)throw Error('End your path or undo the remaining points first.')
      if(!destination&&!title.value.trim())return title.focus()
      if(!name.value.trim())return name.focus()
      const pack=library.install(destination?
        {...destination,version:destination.version+1,designs:[...destination.designs,design()]}:
        {format:accessoryFormat,id:crypto.randomUUID(),version:1,title:title.value,designs:[design()]})
      close()
      window.dispatchEvent(new Event('humanoit-accessories-changed'))
      ctx.notify('Saved to '+pack.title+' in Clothing → Library.')
    }catch(error){status.textContent=error.message}
  },'Save','primary')
  dialog.onkeydown=e=>e.stopPropagation()
  main.append(div('accessory-row',field('Design name',name),field('Placement',placement),field('Side',sides)),
    div('accessory-row',tool,field('Stroke width',width),end,loop,undo),canvas,status,
    div('accessory-row',field('Tint',color),field('Thickness (mm)',thickness),field('Roundness (%)',roundness)),
    div('accessory-row',field('Destination',packs),field('Package name',title)),
    div('modal-bottom',button('Cancel',close,'','secondary'),save))
  render()
  name.select()
}
