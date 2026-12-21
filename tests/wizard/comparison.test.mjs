import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'
import {comparisonSheet} from '../../src/wizard/comparison.js'

test('unsupported stages and cancelled comparisons stop before drawing',async()=>{
  await assert.rejects(comparisonSheet({nodeId:'previews'}),/fitting branch/)
  await assert.rejects(comparisonSheet({nodeId:'body',signal:AbortSignal.abort()}),{name:'AbortError'})
})

// WIZARD_BROWSER=1 node --test tests/wizard/comparison.test.mjs
if(process.env.WIZARD_BROWSER==='1')test('both layouts preserve all four frames and orientation, even on a different capture aspect',async t=>{
  const moduleSource=name=>readFile(new URL('../../src/wizard/'+name+'.js',import.meta.url),'utf8')
  const helper=Buffer.from(await moduleSource('silhouette')).toString('base64')
  const body=Buffer.from(await moduleSource('body-outline')).toString('base64')
  const source=Buffer.from((await moduleSource('comparison')).replace('./silhouette.js','data:text/javascript;base64,'+helper)
    .replace('./body-outline.js','data:text/javascript;base64,'+body))
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.abort())
  const layouts=await page.evaluate(async source=>{
    const {comparisonSheet}=await import('data:text/javascript;base64,'+source)
    const layouts=[]
    for(const nodeId of ['body','head','clothing','hair']){
      const portrait=nodeId==='head'||nodeId==='hair'
      async function frame(side,result,armShift=0){
        const canvas=document.createElement('canvas')
        canvas.width=result?(portrait?360:240):320
        canvas.height=360
        const g=canvas.getContext('2d'),x=canvas.width/2
        g.fillStyle=result?'#525c67':'#c9c9c9'
        g.fillRect(0,0,canvas.width,canvas.height)
        g.translate(x,portrait?150:42)
        if(portrait)g.scale(4,4)
        g.fillStyle='#c99171'
        g.fillRect(-9,10,18,46)
        g.beginPath()
        g.ellipse(0,0,22,28,0,0,2*Math.PI)
        g.fill()
        if(side)g.fillRect(-30,0,12,6)
        g.fillStyle='#45332b'
        g.fillRect(-14,-6,6,5)
        if(!side)g.fillRect(8,-6,6,5)
        g.fillStyle=side?'#294861':'#635579'
        g.fillRect(-25,35,50,134)
        if(!side)g.fillRect(10-x,35+armShift,2*x-20,17)
        g.fillStyle='#222b39'
        g.fillRect(-25,169,22,122)
        g.fillRect(3,169,22,122)
        g.resetTransform()
        // Four asymmetric fiducials touching the outermost image edges.
        for(const [i,color] of ['red','blue','lime','yellow'].entries()){
          g.fillStyle=color
          g.fillRect(i%2?canvas.width-8:0,i<2?0:352,8,8)
        }
        g.fillStyle=side?'#ffaa00':'#00aaff'
        g.fillRect(x-4,0,8,8)
        return new Promise(resolve=>canvas.toBlob(resolve))
      }
      const input={nodeId,reference:{front:await frame(false,false),side:await frame(true,false)},
        result:{front:await frame(false,true),side:await frame(true,true)}}
      const file=await comparisonSheet(input)
      if(nodeId==='body'||nodeId==='head'){
        const blank=document.createElement('canvas')
        const g=blank.getContext('2d')
        g.fillStyle='#808080'
        g.fillRect(0,0,blank.width,blank.height)
        const front=await new Promise(resolve=>blank.toBlob(resolve))
        if(nodeId==='head'){
          const pair=[[.5,.12,.65],[.5,.12,.65]]
          input.headFrame={front:pair,side:pair}
          await comparisonSheet(input)
        }
        if(nodeId==='body'){
          const shifted={...input,result:{...input.result,front:await frame(false,true,-9)}}
          const miss=await comparisonSheet(shifted).then(()=>'',e=>e.message)
          if(!miss.includes('Arms')||!miss.includes('high'))throw Error('Missed arm shift: '+miss)
          await comparisonSheet({...shifted,draft:true})
          const side=input.reference.side
          const bad={...input,reference:{side,front:side}}
          const issue=await comparisonSheet(bad).then(()=>'',e=>e.message)
          if(!issue.includes('FRONT reference: Expected arms'))throw Error('Unmatched posture accepted for review')
        }
        const invalid={...input,result:{...input.result,front}}
        const reason=await comparisonSheet(invalid).then(()=>'',e=>e.message)
        if(!reason.includes('FRONT result: No clear silhouette'))throw Error('Wrong review response: '+reason)
        const draft=await createImageBitmap(await comparisonSheet({...invalid,draft:true}))
        g.drawImage(draft,0,0,1600,160,0,0,300,150)
        const header=g.getImageData(0,0,300,150).data
        if(!header.some((r,i)=>i%4===0&&r>235&&header[i+2]<160))throw Error('Missing draft warning')
        draft.close()
      }
      const image=await createImageBitmap(file)
      const canvas=document.createElement('canvas')
      canvas.width=image.width
      canvas.height=image.height
      const ctx=canvas.getContext('2d')
      ctx.drawImage(image,0,0)
      const pixels=[]
      for(let index=0;index<4;index++){
        const result=index%2,side=index>1
        const x=portrait?(result?1784:616):(side?1600:0)+(result?1188:412)
        const y=portrait?(side?1800:600):805
        const height=portrait?1000:855
        const scale=height/360
        const width=(result?(portrait?360:240):320)*scale
        pixels.push(Array.from(ctx.getImageData(x,y-height/2+4*scale,1,1).data.slice(0,3)))
        for(const dy of [-1,1])for(const dx of [-1,1]){
          const px=x+dx*(width/2-4*scale),py=y+dy*(height/2-4*scale)
          pixels.push(Array.from(ctx.getImageData(px,py,1,1).data.slice(0,3)))
        }
      }
      layouts.push({nodeId,size:file.size,name:file.name,width:image.width,height:image.height,pixels})
      image.close()
    }
    return layouts
  },source.toString('base64'))
  for(const {nodeId,size,name,width,height,pixels} of layouts){
    const portrait=nodeId==='head'||nodeId==='hair'
    assert.deepEqual([width,height],portrait?[2400,2400]:[3200,1600])
    assert.equal(name,nodeId+'-review.png')
    assert.ok(size<12*1024*1024)
    const corners=[[255,0,0],[0,0,255],[0,255,0],[255,255,0]]
    const front=[[0,170,255],...corners],side=[[255,170,0],...corners]
    assert.deepEqual(pixels,[...front,...front,...side,...side])
  }
})

if(process.env.WIZARD_BROWSER==='1')test('studio gradients contribute no silhouette or false crown',async t=>{
  const {moods}=await import('../../src/studio/rig-light.js')
  const photo=await readFile(new URL('../../src/app/photo.js',import.meta.url),'utf8')
  const painter=photo.slice(photo.indexOf('function paintBackground('),photo.indexOf('export function thumbnail'))
  const source=await readFile(new URL('../../src/wizard/silhouette.js',import.meta.url))
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.abort())
  const rows=await page.evaluate(async({source,painter,moods})=>{
    const {silhouetteMarks}=await import('data:text/javascript;base64,'+source)
    const paint=Function('moods','solidBackdrop',painter+';return paintBackground')(moods,()=>null)
    const full=document.createElement('canvas'),small=document.createElement('canvas')
    full.width=1024
    full.height=1152
    small.width=569
    small.height=640
    const g=full.getContext('2d'),ctx=small.getContext('2d',{willReadFrequently:true})
    const rows=[]
    for(const light of Object.keys(moods))for(const portrait of [false,true]){
      paint({s:{look:{light}}},g,full)
      function measure(){
        ctx.drawImage(full,0,0,569,640)
        try{
          const [x,y,b]=silhouetteMarks(ctx.getImageData(0,0,569,640),portrait)
          return [x*569,y*640,b*640]
        }catch(e){return e.message}
      }
      const empty=measure()
      g.save()
      g.scale(1024/569,1152/640)
      g.fillStyle='#a34e41'
      if(portrait){
        g.fillRect(120,90,320,350)
        g.fillRect(192,440,176,130)
        g.fillRect(0,570,569,70)
      }else{
        g.fillRect(245,90,70,480)
        g.fillRect(55,175,450,25)
      }
      g.restore()
      rows.push({light,portrait,empty,marks:measure()})
    }
    return rows
  },{source:source.toString('base64'),painter,moods})
  for(const {light,portrait,empty,marks} of rows){
    assert.equal(empty,'No clear silhouette.',light)
    assert.deepEqual(marks,[280,90,portrait?440:570],light)
  }
})
