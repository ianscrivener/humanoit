import {attr,button,div,h,info,span} from './ui.js'
import {depthActions,openDepth} from '../motion/depth-sequence.js'
import {depthTracker} from '../motion/depth-tracker.js'

// Render a small shaded depth preview locally. The camera image and picked
// calibration points are discarded when the panel is closed.
function preview(camera,canvas){
  const {width,height,fx,fy}=camera
  const scale=Math.min(1,640/Math.max(width,height))
  canvas.width=Math.round(width*scale)
  canvas.height=Math.round(height*scale)
  canvas.style.maxWidth=220*width/height+'px'
  const g=canvas.getContext('2d'),pixels=g.createImageData(canvas.width,canvas.height)
  return (index,points)=>{
    const frame=camera.read(index)
    let offset=0
    for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
      const u=Math.floor(x*width/canvas.width),v=Math.floor(y*height/canvas.height)
      const i=v*width+u,z=frame?.[i]
      let shade=0
      if(z&&z<65535){
        const dx=u?(z-frame[i-1])*fx/z:0,dy=v?(z-frame[i-width])*fy/z:0
        shade=36+200*Math.max(0,(1+(dx+dy)*.6)/Math.sqrt(1.72*(1+dx*dx+dy*dy)))
      }
      pixels.data[offset++]=shade
      pixels.data[offset++]=shade
      pixels.data[offset++]=shade
      pixels.data[offset++]=255
    }
    g.putImageData(pixels,0,0)
    for(const [x,y] of points){
      g.beginPath()
      g.arc((x+.5)*canvas.width/width,(y+.5)*canvas.height/height,canvas.width*.014,0,Math.PI*2)
      g.lineWidth=Math.max(1,canvas.width*.005)
      g.strokeStyle='#55ffd6'
      g.stroke()
    }
  }
}

function calibrate(camera,cancel,signal,hasLipClosure){
  signal.throwIfAborted()
  const {width,height,count,fps}=camera
  const valid=i=>Number.isInteger(i)&&i>=0&&i<count
  const calibration={neutral:0,start:0}
  const fields={neutral:'Neutral',...depthActions,start:'Take start'}
  if(!hasLipClosure)delete fields.mouthClose
  for(const key of Object.keys(fields)){
    const index=camera.calibration?.[key]
    if(index!=null){
      if(!valid(index))throw Error('Invalid '+fields[key]+' frame in depth calibration.')
      calibration[key]=index
    }
  }
  let points=Array.isArray(camera.anchors)&&camera.anchors.length===3&&camera.anchors.every(p=>
    Array.isArray(p)&&p.length===2&&p[0]>=0&&p[0]<width&&p[1]>=0&&p[1]<height&&p.every(Number.isFinite))?camera.anchors.slice():[]
  return new Promise((resolve,reject)=>{
    const canvas=h('canvas'),draw=preview(camera,canvas)
    const track=attr(h('input','motion-time'),{type:'range',min:0,max:count-1,step:1,'aria-label':'Depth frame'})
    track.value=calibration.neutral
    const clock=span('motion-clock'),hint=info(''),error=info('')
    const picks=div('depth-picks')
    const reset=button('Mark face',()=>{points=[];track.value=calibration.neutral;refresh()},'ScanFace','secondary')
    const solve=button('Track depth',()=>{
      try{
        if((count-1-calibration.start)/fps<1/30)throw Error('Choose an earlier take start.')
        const tracker=depthTracker(camera,{anchors:points,calibration})
        panel.remove()
        signal.removeEventListener('abort',abort)
        resolve({tracker,start:calibration.start})
      }catch(e){error.textContent=e.message}
    },'Activity','primary fill')
    const panel=div('stack depth-setup',canvas,div('split',clock,reset),track,hint,picks,error,solve)
    cancel.before(panel)
    const abort=()=>reject(signal.reason)
    signal.addEventListener('abort',abort,{once:true})
    const buttons=Object.entries(fields).map(([key,label])=>{
      const pick=button(label,()=>{
        const index=+track.value
        if(index===calibration[key]&&key!=='neutral'&&key!=='start')delete calibration[key]
        else calibration[key]=index
        refresh()
      },'','secondary')
      picks.append(pick)
      return {key,label,pick}
    })
    function refresh(){
      const index=+track.value
      clock.textContent='Frame '+index+' · '+(index/fps).toFixed(2)+' s'
      error.textContent=''
      hint.textContent=points.length<3?[
        'On the neutral frame, mark the eye center on the left of the image.',
        'Mark the eye center on the right of the image.',
        'Mark the center of the closed lips.'
      ][points.length]:'Scrub to each full expression and assign its frame below. Select an assignment again to clear it. Set Take start to skip calibration.'
      for(const {key,label,pick} of buttons){
        pick.textContent=label+(calibration[key]!=null?' · '+calibration[key]:'')
        pick.setAttribute('aria-pressed',String(calibration[key]===index))
      }
      solve.disabled=points.length<3||!Object.keys(depthActions).some(key=>calibration[key]!=null)
      draw(index,index===calibration.neutral?points:[])
    }
    canvas.onclick=e=>{
      if(points.length>=3)return
      const box=canvas.getBoundingClientRect()
      if(!points.length)calibration.neutral=+track.value
      if(+track.value!==calibration.neutral){track.value=calibration.neutral;refresh();return}
      points.push([Math.floor((e.clientX-box.left)*width/box.width),Math.floor((e.clientY-box.top)*height/box.height)])
      refresh()
    }
    track.oninput=refresh
    refresh()
  })
}

export async function trackDepth(file,status,cancel,signal,update,hasLipClosure){
  const camera=await openDepth(file,signal)
  signal.throwIfAborted()
  status.textContent='Calibrate depth'
  const {tracker,start}=await calibrate(camera,cancel,signal,hasLipClosure)
  const {fps,count}=camera
  let last=performance.now()
  for(let i=start;i<count;i++){
    signal.throwIfAborted()
    update((i-start)/fps,tracker.sample(i),(count-1-start)/fps)
    if(performance.now()-last>14){
      await new Promise(resolve=>requestAnimationFrame(resolve))
      last=performance.now()
    }
  }
}
