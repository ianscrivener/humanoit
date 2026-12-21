import {getAsset} from '../app/storage.js'
import {bitmap} from '../studio/overrides.js'

// Use the same fixed frontal projection as moveSkin. Only draw this guide
// on the preview canvas. Saved masks must contain just the brush strokes.
function drawGuide(g,body){
  const {anchor:p,triangles:ids}=body
  const size=g.canvas.width
  g.save()
  g.translate(size*.5,size*.5)
  g.scale(size/.18,-size/.18)
  g.translate(0,-1.59)
  g.beginPath()
  for(let i=0;i<ids.length;i+=3){
    const a=3*ids[i],b=3*ids[i+1],c=3*ids[i+2]
    if(p[a+1]<1.495||p[a+1]>1.685||p[a+2]<.055)continue
    const front=(p[b]-p[a])*(p[c+1]-p[a+1])-(p[c]-p[a])*(p[b+1]-p[a+1])
    if(front<=0)continue
    g.moveTo(p[a],p[a+1])
    g.lineTo(p[b],p[b+1])
    g.lineTo(p[c],p[c+1])
    g.closePath()
  }
  g.strokeStyle='#6442dd'
  g.lineWidth=.00021
  g.stroke()
  g.restore()
}

// Edit a private grayscale draft. The reference is only composited into
// the preview, never into the mask stored with the project.
export async function maskPainter(files,key,body,cancel,apply){
  const mask=files[key+'Mask'],reference=files[key+'Color']||files[key+'Normal']
  const root=document.createElement('div')
  root.className='pose-painter'
  root.innerHTML=`
    <small>Paint white to reveal the map or black to hide it. The preview shows the raw mask before inversion.</small>
    <canvas aria-label="Expression mask"></canvas>
    <label class="sk-view">Show guide<input type="checkbox" checked></label>
    <label class="sk-view">Brush<select><option value="white">Reveal</option><option value="black">Hide</option></select></label>
    <label class="sk-view">Size<input type="range" min="1" max="40" value="10"></label>
    <div class="sk-actions"><button>Fill white</button><button>Fill black</button><button>Undo</button></div>
    <div class="sk-actions"><button>Cancel</button><button class="sk-reset">Apply mask</button></div>
    <small role="status"></small>`
  const [white,black,undo,discard,commit]=root.querySelectorAll('button')
  const sizeInput=root.querySelector('[type=range]'),brush=root.querySelector('select')
  const overlay=root.querySelector('[type=checkbox]')
  const hasGuide=!!(body?.anchor&&body?.triangles)
  overlay.parentElement.hidden=!reference&&!hasGuide
  const view=root.querySelector('canvas')
  const draft=document.createElement('canvas'),guide=document.createElement('canvas')
  const size=mask?.width||reference?.width||512
  if(!Number.isInteger(size)||size<32||size>1024)throw Error('Replace the invalid map before painting.')
  const display=Math.max(size,512)
  draft.width=draft.height=size
  for(const canvas of [view,guide])canvas.width=canvas.height=display
  const pen=draft.getContext('2d',{willReadFrequently:true})
  const preview=view.getContext('2d'),background=guide.getContext('2d')
  async function draw(context,item){
    const image=await bitmap(await getAsset(item.id))
    try{context.drawImage(image,0,0,context.canvas.width,context.canvas.height)}finally{image.close()}
  }
  function fill(value){
    pen.fillStyle=value
    pen.fillRect(0,0,size,size)
  }
  if(mask){
    await draw(pen,mask)
    const pixels=pen.getImageData(0,0,size,size)
    const data=pixels.data
    for(let i=0;i<data.length;i+=4)data[i+1]=data[i+2]=data[i]
    pen.putImageData(pixels,0,0)
  }else fill('white')
  if(reference)await draw(background,reference)
  if(hasGuide)drawGuide(background,body)
  overlay.onchange=()=>show()
  function show(){
    preview.fillStyle='#777'
    preview.fillRect(0,0,display,display)
    preview.drawImage(draft,0,0,display,display)
    if(overlay.checked){
      preview.globalAlpha=.35
      preview.drawImage(guide,0,0)
      preview.globalAlpha=1
    }
  }
  let last
  const history=[]
  function remember(){
    history.push(pen.getImageData(0,0,size,size))
    if(history.length>5)history.shift()
    undo.disabled=false
  }
  undo.disabled=true
  undo.onclick=()=>{
    if(history.length)pen.putImageData(history.pop(),0,0)
    undo.disabled=!history.length
    show()
  }
  white.onclick=()=>{remember();fill('white');show()}
  black.onclick=()=>{remember();fill('black');show()}
  function paint(e){
    const bounds=view.getBoundingClientRect()
    const x=(e.clientX-bounds.left)*size/bounds.width,y=(e.clientY-bounds.top)*size/bounds.height
    const radius=Math.max(1,size*sizeInput.value/200)
    const steps=last?Math.ceil(Math.hypot(x-last.x,y-last.y)/(.35*radius)):1
    for(let i=1;i<=steps;i++){
      const u=last?last.x+(x-last.x)*i/steps:x,v=last?last.y+(y-last.y)*i/steps:y
      const gradient=pen.createRadialGradient(u,v,0,u,v,radius)
      gradient.addColorStop(0,brush.value)
      gradient.addColorStop(1,brush.value==='white'?'#ffffff00':'#00000000')
      pen.fillStyle=gradient
      pen.fillRect(u-radius,v-radius,2*radius,2*radius)
    }
    last={x,y,id:e.pointerId}
    show()
  }
  view.onpointerdown=e=>{
    if(last||e.button!==0)return
    view.setPointerCapture(e.pointerId)
    remember()
    paint(e)
  }
  view.onpointermove=e=>{if(e.pointerId===last?.id)paint(e)}
  view.onlostpointercapture=e=>{if(e.pointerId===last?.id)last=null}
  discard.onclick=cancel
  commit.onclick=()=>{
    commit.disabled=true
    draft.toBlob(async blob=>{
      if(!root.isConnected)return
      if(blob)await apply(new File([blob],key+'Mask.png',{type:'image/png'}))
      else root.querySelector('[role=status]').textContent='Could not save the mask. Try again.'
      commit.disabled=false
    },'image/png')
  }
  show()
  return root
}
