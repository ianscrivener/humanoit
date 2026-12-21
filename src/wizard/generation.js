import {fittingTemplateId} from './model.js'
import {localFetch} from '../platform/companion.js'
import {preferredImageModel} from './image-model.js'

// The duplicate profile on a back sheet is a scale guide. Only a front job
// owns its side slot, so a back revision can never overwrite that profile.
const slots={
  master:['master'],
  'body-front':['body-front','body-side'],
  'body-back':['body-back'],
  'dressed-front':['dressed-front','dressed-side'],
  'dressed-back':['dressed-back'],
  face:['face-front','face-side'],
  hair:['hair-front','hair-side']
}

export function generationPlan({state,nodeId,job,prompt='',imageIds}){
  const master=job==='master'
  if(!Object.hasOwn(slots,job)||nodeId!==(master?'ideation':'previews'))throw Error('Unknown image job for this stage.')
  if(!state.started||state.paused||!['ready','working','error'].includes(state.nodes[nodeId].status))
    throw Error('This stage is not ready for generation.')
  const {ideation,previews}=state.nodes
  const refs=[],lines=[
    'Create a high fidelity character reference on a seamless middle gray background. Use even diffuse lighting. No text, labels, grid, borders or props.',
    'Keep the exact identity, facial landmarks, asymmetry, complexion, proportions, build and fitness of the subject. Preserve the source style.'
  ]
  if(master){
    const brief=ideation.messages.find(m=>m.role==='user'&&m.images.length)
    refs.push(...(imageIds??brief?.images??[]))
    lines.push('Compose one person from the references. Show a single front view, standing comfortably with arms slightly apart. Include the entire person from crown to soles with a margin. Reproduce the full outfit, shoes, accessories and hairstyle in fine detail.')
    if(brief?.text)lines.push('Original brief: '+brief.text)
  }else{
    if(ideation.status!=='approved'||!ideation.outputs.master)throw Error('Approve the master before generating views.')
    if(previews.outputs.template!==fittingTemplateId)throw Error('The built-in fitting template is missing. Reload the editor.')
    if(ideation.outputs.master===fittingTemplateId)throw Error('Use a separate approved character portrait.')
    refs.push(ideation.outputs.master,fittingTemplateId)
    const [kind,view]=job.split('-'),back=view==='back'
    lines.push(
      'Image 1 is the approved character. Match its identity, build, fitness, complexion and style exactly. Image 2 is the fitting template. Ignore its identity, proportions, grid and labels.',
      'Use image 2 for orthographic alignment and profile direction. Create exactly two orthographic views side by side, each centered in its own equal half of one landscape image. Leave clear space on both sides of the midpoint.',
      'Left half: '+(back?'directly from behind.':'straight front view.')+' Right half: strict 90 degree profile facing LEFT toward the center of the sheet, nose pointing to screen left. No three-quarter views.',
      'Hold the same scale, level camera, neutral expression, eye height and chin height in both halves. Keep details on the correct anatomical side.'
    )
    if(view){
      lines.push('Match the full height T-pose in image 2, arms straight out horizontally from the shoulders. Keep both feet flat and level at the same baseline in each view. In strict profile the far foot and arm may be hidden behind the near ones. Do not stagger the stance to show them. Leave margins around every fingertip, crown and sole.')
      if(kind==='body'){
        lines.push('Use the bald scalp, bare feet and fitting outfit in image 2 only as a wardrobe guide. Take chest shape and depth exclusively from image 1. Use flat unpadded fabric that follows the actual torso without added volume, cups, shaped seams or painted shadows. Dress the character in solid gray-blue opaque fitted short shorts and a snug long-sleeve crop top with the midriff visible. Keep the fitting set near #555866 and leave off accessories. Preserve the precise body outline.')
      }else lines.push('Use image 2 only for pose and layout. Keep the complete original outfit, accessories, footwear and hair. Match every seam, material and hair detail from image 1.')
      const profile=previews.outputs[kind+'-side']
      if(back&&profile&&!refs.includes(profile)){
        refs.push(profile)
        lines.push('Match the profile in image '+refs.length+' exactly for scale, pose and placement.')
      }
    }else{
      lines.push('Use the view angles from image 2 for detailed head and shoulder portraits. Exclude the torso and arms. Frame the full crown, chin and neck. Preserve the eyes, brows, ears, lips and jaw exactly.',
        kind==='face'?'Match the bald look in image 2 with a clearly visible scalp and ears. Match crown height and skull depth, neutral head pitch, natural eyelid opening and gaze, lip seam, jaw taper, freckles and asymmetric marks. Preserve the original skin texture without beauty retouching or invented makeup. Remove headwear, eyewear and accessories.':
          'Use image 2 only for alignment. Match the original hairstyle from image 1, hairline, texture, part, cut, length and volume. Show the full silhouette of the hair with a margin. Remove headwear and accessories.')
    }
    refs.push(...(imageIds??[]))
  }
  const ids=[...new Set(refs)]
  if(!ids.length||ids.length>14)throw Error('Choose 1–14 references including any automatic inputs.')
  if(ids.some(id=>!Object.hasOwn(state.images,id)))throw Error('An image is missing from this wizard.')
  if(prompt.trim())lines.push('Additional direction: '+prompt.trim())
  const text=lines.join('\n')
  if(text.length>16000)throw Error('Shorten the brief or the additional direction.')
  return {ids,prompt:text,aspectRatio:master?'9:16':'16:9'}
}

// Re-encode locally to leave photo metadata behind. Fit multiple large
// originals into one request without silently dropping a reference.
export async function reference(url,budget){
  if(!url?.startsWith('blob:'))throw Error('A reference is unavailable. Attach it again.')
  const image=new Image()
  image.src=url
  await image.decode()
  const canvas=document.createElement('canvas'),g=canvas.getContext('2d')
  let scale=Math.min(1,3072/Math.max(image.naturalWidth,image.naturalHeight))
  for(let attempt=0;attempt<5;attempt++){
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale))
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale))
    g.fillStyle='#888'
    g.fillRect(0,0,canvas.width,canvas.height)
    g.drawImage(image,0,0,canvas.width,canvas.height)
    const data=canvas.toDataURL('image/jpeg',0.96)
    if(data==='data:,')throw Error('Unable to prepare a reference.')
    if(data.length<=budget)return data
    scale*=0.95*Math.sqrt(budget/data.length)
  }
  throw Error('Choose fewer or smaller references.')
}

async function splitSheet(job,data,signal){
  if(typeof data!=='string'||!/^data:image\/(png|jpeg|webp);base64,/.test(data))throw Error('Nano Banana returned no usable image.')
  const image=new Image()
  image.src=data
  await image.decode()
  const width=image.naturalWidth,height=image.naturalHeight
  if(job==='master'){
    if(height<=width)throw Error('Expected a vertical standing portrait.')
    const blob=await (await fetch(data,{signal})).blob()
    return {master:new File([blob],'master.'+blob.type.split('/')[1],{type:blob.type})}
  }
  if(width<=height)throw Error('Expected a landscape sheet with two side-by-side views.')
  const half=Math.floor(width/2),files={}
  const canvas=document.createElement('canvas')
  canvas.height=height
  for(const [index,slot] of slots[job].entries()){
    signal?.throwIfAborted()
    canvas.width=index?width-half:half
    canvas.getContext('2d').drawImage(image,-index*half,0)
    const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
    if(!png)throw Error('Could not crop the generated views.')
    files[slot]=new File([png],slot+'.png',{type:'image/png'})
  }
  return files
}

export async function generate(options){
  const {imageUrl,signal,job}=options
  const {ids,prompt,aspectRatio}=generationPlan(options)
  const modelId=options.modelId??preferredImageModel()
  const images=[]
  for(const id of ids){
    signal?.throwIfAborted()
    images.push(await reference(imageUrl(id),18e6/ids.length))
  }
  signal?.throwIfAborted()
  const response=await localFetch('wizard','/api/humanoit/wizard/generate',{
    method:'POST',signal,redirect:'error',cache:'no-store',
    headers:{'X-Humanoit':'wizard','Content-Type':'application/json'},
    body:JSON.stringify({requestId:crypto.randomUUID(),prompt,aspectRatio,images,imageSize:'2K',...(modelId?{modelId}:{})})
  },{interactive:false})
  const result=await response.json().catch(()=>null)
  if(!response.ok||!result)throw Error(result?.error||'Cannot generate images. Check Companion and Nano Banana settings.')
  const files=await splitSheet(job,result.image,signal)
  signal?.throwIfAborted()
  return files
}
