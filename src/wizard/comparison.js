import {bodyOutline,bodyDifference} from './body-outline.js'
import {silhouetteMarks} from './silhouette.js'

// The caller supplies the approved views and fresh editor captures. Preserve
// the entire frame, including the silhouette and any visible fitting errors.
const angles=['front','side']
const roles=['reference','result']
const limit=12*1024*1024

function label(ctx,text,x,y,size,color){
  ctx.font='600 '+size+'px system-ui, sans-serif'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  ctx.fillStyle=color
  ctx.fillText(text,x,y)
}

// Coordinates are fractions of the *individual source frame*. Use the
// union of extents to keep both frames intact. Never rotate or warp a face.
export function registeredFrames(images,marks,width,height){
  const bounds=images.map(({width:w,height:h},i)=>{
    const [x,crown,chin]=marks[i],span=chin-crown
    if(!(span>=.2&&x>=0&&x<=1&&crown>=0&&chin<=1))throw Error('Check crown and chin marks.')
    return {left:x*w/h/span,right:(1-x)*w/h/span,top:crown/span,bottom:(1-crown)/span}
  })
  const max=k=>Math.max(...bounds.map(b=>b[k]))
  const scale=Math.min(width/(max('left')+max('right')),height/(max('top')+max('bottom')))
  const x=(width+scale*(max('left')-max('right')))/2,y=(height+scale*(max('top')-max('bottom')))/2
  return bounds.map(b=>[x-b.left*scale,y-b.top*scale,(b.left+b.right)*scale,(b.top+b.bottom)*scale])
}

export function measure(image,portrait,manual,view,inspect){
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,640/Math.max(image.width,image.height))
  canvas.width=Math.max(1,Math.round(image.width*scale))
  canvas.height=Math.max(1,Math.round(image.height*scale))
  const ctx=canvas.getContext('2d')
  ctx.drawImage(image,0,0,canvas.width,canvas.height)
  return silhouetteMarks(ctx.getImageData(0,0,canvas.width,canvas.height),portrait,manual,view,inspect)
}

function pair(ctx,index,reference,result,portrait,marks,draft,nodeId){
  const width=portrait?2400:1600,height=portrait?1200:1600
  const x=portrait?0:index*width,y=portrait?index*height:0
  const outer=portrait?40:32,gap=16
  const panel=(width-outer*2-gap)/2
  const top=portrait?100:160,bottom=portrait?100:150
  const available=height-top-bottom
  const angle=index?'LEFT PROFILE':'FRONT'
  const detected=[],profiles=[]
  for(const [i,image] of [reference,result].entries()){
    try{
      detected.push(measure(image,portrait,marks?.[i],angles[index],
        nodeId==='body'?scan=>profiles.push(bodyOutline(scan,angles[index])):undefined))
    }catch(error){
      if(!draft){
        const tip=nodeId==='head'&&!marks?'Supply measured headFrame marks for a visible head or recapture.':
          'Use one fully framed '+(portrait?'head with visible neck':'standing figure')+' on a plain contrasting background.'
        throw Error(angle+' '+roles[i]+': '+error.message+' '+tip)
      }
      break
    }
  }
  marks=detected.length===2?detected:null
  const difference=profiles.length===2&&bodyDifference(...profiles,angles[index])
  if(difference?.block&&!draft)throw Error(angle+' · '+difference.text+'. Compare a Body draft first. Check the actual T stance and fitInputs before refitting.')
  if(difference){
    label(ctx,angle,x+width/2,y+52,55,'#e6e9ed')
    label(ctx,difference.text,x+width/2,y+119,38,'#ffd089')
  }else if(marks)label(ctx,angle,x+width/2,y+top/2,portrait?54:68,'#e6e9ed')
  else label(ctx,angle+' · DRAFT · UNALIGNED',x+width/2,y+top/2,48,'#ffd089')
  const mid=y+top+available/2
  const aligned=marks&&registeredFrames([reference,result],marks,panel,available)
  // Match the height of both frames where possible, even if the reference
  // and viewport have slightly different aspect ratios.
  const ratio=Math.max(reference.width/reference.height,result.width/result.height)
  const h=Math.min(available,panel/ratio)
  for(const [i,image] of [reference,result].entries()){
    const left=x+outer+i*(panel+gap)
    const w=h*image.width/image.height
    const center=left+panel/2
    ctx.fillStyle='#34373b'
    ctx.fillRect(left,y+top,panel,available)
    if(aligned){
      const [dx,dy,rw,rh]=aligned[i]
      ctx.drawImage(image,left+dx,y+top+dy,rw,rh)
    }else ctx.drawImage(image,center-w/2,mid-h/2,w,h)
    label(ctx,i?'Fitted result':'Approved view',center,y+height-bottom/2,portrait?56:68,i?'#a7e0cb':'#eff1f3')
  }
}

async function encode(canvas,type,quality){
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,type,quality))
  if(!blob)throw Error('Could not encode the comparison sheet.')
  return blob
}

export async function comparisonSheet({nodeId,reference,result,signal,headFrame,draft=false}){
  signal?.throwIfAborted()
  if(!['body','head','hair','clothing'].includes(nodeId))throw Error('Choose a fitting branch to compare.')
  const portrait=nodeId==='head'||nodeId==='hair'
  const canvas=document.createElement('canvas')
  canvas.width=portrait?2400:3200
  canvas.height=portrait?2400:1600
  const ctx=canvas.getContext('2d',{alpha:false})
  ctx.imageSmoothingQuality='high'
  ctx.fillStyle='#1b1e22'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle='#505358'
  if(portrait)ctx.fillRect(40,1198,2320,4)
  else ctx.fillRect(1598,32,4,1536)
  for(const [index,angle] of angles.entries()){
    const frames=[]
    try{
      for(const role of roles){
        const file=(role==='reference'?reference:result)?.[angle]
        if(!(file instanceof Blob)||file.type&&!/^image\/(png|jpeg|webp)$/.test(file.type))
          throw Error('Missing '+angle+' '+role+' image.')
        try{
          frames.push(await createImageBitmap(file))
        }catch{
          throw Error('Cannot decode '+angle+' '+role+'. Supply a valid PNG, JPEG or WebP image.')
        }
        signal?.throwIfAborted()
      }
      pair(ctx,index,...frames,portrait,nodeId==='head'&&headFrame?.[angle],draft,nodeId)
    }finally{
      for(const frame of frames)frame.close()
    }
  }
  const png=await encode(canvas,'image/png')
  signal?.throwIfAborted()
  if(png.size<limit)return new File([png],nodeId+'-review.png',{type:png.type})
  // Detailed renders can exceed the wizard's transfer limit as PNG.
  for(const quality of [0.97,0.92]){
    const jpeg=await encode(canvas,'image/jpeg',quality)
    signal?.throwIfAborted()
    if(jpeg.size<limit)return new File([jpeg],nodeId+'-review.jpg',{type:jpeg.type})
  }
  throw Error('Comparison sheet exceeds the 12 MiB image limit.')
}
