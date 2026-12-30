import {chromium} from 'playwright-core'
import {isolate,loopbackOrigin} from '../drawing.mjs'

// A fresh, local-only development session. Verify the actual shader data,
// including the packed 1001 slice before sampling and the green convention.
export async function verifyTexture(url,file,expected){
  const origin=loopbackOrigin(url)
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1450,height:980},reducedMotion:'reduce'})
    const errors=await isolate(page,origin)
    await page.goto(origin+'/editor.html?qa=1&preset=asian&motion=off',{waitUntil:'domcontentloaded'})
    await page.waitForFunction(()=>document.documentElement.dataset.ready==='true',null,{timeout:90000})
    if(!await page.evaluate(()=>!!window.humanoit?.model))
      throw Error('Use the local original editor for --verify-url. Convert the Web copy with petite.mjs.')
    const input=await page.evaluateHandle(()=>{
      const el=document.createElement('input')
      el.type='file'
      return el
    })
    await input.asElement().setInputFiles(file)
    await page.evaluate(async el=>{
      if(!await window.humanoit.importDocument(el.files[0]))throw Error('Could not open the private trial.')
    },input)
    await page.waitForFunction(()=>!humanoit.loading&&!humanoit.pending&&!humanoit.stage.figure.surface.overrides.pending)
    const result=await page.evaluate(async expected=>{
      const ctx=window.humanoit,{figure}=ctx.stage
      const {faceTile}=await import('/scripts/fit/normal-study/uv.mjs')
      const {chart}=faceTile(ctx.body)
      const meta=ctx.s.attachments.mapFaceNormal
      if(chart!==expected.chart||meta?.id!==expected.assetSha256)
        throw Error('The editor mapped the normal to a different UV chart or asset.')
      const {uniforms:u,overrides}=figure.surface,texture=u.customRelief.value
      if(!overrides.enabled||!texture?.isDataArrayTexture||texture.flipY||texture.colorSpace!=='')
        throw Error('Expected a linear normal array in original row order.')
      const strength=u.customFace.value.y,detail=u.customFaceDetail.value,green=u.customGreen.value
      const scatter=u.customFaceScatter?.value??0
      if(Math.abs(scatter-(expected.scatter??0)/100)>1e-6||
         !!figure.surface.material.defines?.FACE_SCATTER_MAP!==(scatter>0))
        throw Error('The face normal diffuse-scatter control is not active as requested.')
      if(Math.abs(strength-expected.strength/100)>1e-6||Math.abs(detail-expected.detailOver/100)>1e-6||
         green!==(expected.directX?-1:1))throw Error('Shader normal mixing differs from the proposed settings.')
      const {width,height,data}=texture.image
      if(height!==expected.size||width!==height*2)throw Error('The renderer resampled the face texture.')
      const rgb=new Uint8Array(height*height*3)
      for(let y=0,j=0;y<height;y++)for(let x=0,k=y*width*4;x<height;x++,k+=4){
        rgb[j++]=data[k];rgb[j++]=data[k+1];rgb[j++]=data[k+2]
      }
      const digest=await crypto.subtle.digest('SHA-256',rgb)
      const rgbSha256=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
      if(rgbSha256!==expected.rgbSha256)throw Error('Normal values or row order changed in the editor.')
      return {chart,width,height,strength,detail,scatter,green,flipY:texture.flipY,rgbSha256}
    },expected)
    if(errors.length)throw Error('The local editor reported an error. '+errors[0])
    return result
  }finally{await browser.close()}
}
