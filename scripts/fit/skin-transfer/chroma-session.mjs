import {reviewFrame} from '../../../src/automation/review-capture.js'
import {getAsset} from '../../../src/app/storage.js'
import {packFaceChroma} from '../../../src/skin/face-chroma.js'
import {measureChromaProbes} from '../render-lab/chroma-probes.mjs'
import {nativeScene} from '../render-lab/native.mjs'
import {hashes} from '../render-lab/packet.mjs'
import {normalStatus} from '../render-lab/normal-score.mjs'
import {measureChroma} from './observe.mjs'
import {checkCalibration} from './analysis.mjs'
import {solveSkinChroma} from './chroma-solve.mjs'
import {addSample,createLayer,mergeLayers} from './chroma-atlas.mjs'
import {chromaProof} from './chroma-proof.mjs'
import {parityStats} from '../render-lab/confidence.mjs'

function encode(data){
  let out=''
  for(let i=0;i<data.length;i+=8192)out+=String.fromCharCode(...data.subarray(i,i+8192))
  return btoa(out)
}

export async function calibratedChroma(ctx,files,options){
  return measureChroma(ctx,files,async ({frame,mesh,lab,draw,passes,ids,masks,replay,normal,detectors})=>{
    const {settings,gates}=lab.report
    const probes=measureChromaProbes(draw,settings,lab.front)
    const report={gates,hashes:ids,detectors,normal,replay,probeParity:probes.parity}
    const solutions={},layers=[]
    if(options.skin!==false){
      const skin=solveSkinChroma({mesh,lab,ids,passes,masks,probes,strength:options.strength,
        pairedOnly:options.pairedOnly})
      report.skin=skin.report
      if(skin.report.pass)solutions.skin=skin
    }
    if(options.lips){
      const {solveLipChroma}=await import('../lip-color/solve.mjs')
      const lip=await solveLipChroma({mesh,lab,passes,draw,probes})
      report.lips=lip.report
      if(lip.samples?.length&&report.lips.training?.every(band=>band.some(n=>n>=12)))solutions.lips=lip
    }
    report.preflight=Object.keys(solutions).length>0&&(!options.lips||!!solutions.lips)&&
      (options.skin===false||!!solutions.skin)
    if(!report.preflight||options.measureOnly)return {report}
    for(const [name,solution] of Object.entries(solutions)){
      const layer=createLayer(mesh,name)
      for(const sample of solution.samples)addSample(layer,sample,sample.logRG,sample.logBG,sample.confidence)
      if(!layer.report.accepted)throw Error('No valid '+name+' sample reached the face.')
      layers.push(layer)
    }
    const atlas=mergeLayers(...layers)
    const {chart,size}=atlas
    report.atlas={...atlas.report,chart,size}
    if(!atlas.report.active)throw Error('Empty colour correction.')
    const prior=ctx.s.look.mapFaceChromaStrength
    const base=structuredClone({look:ctx.s.look,attachments:ctx.s.attachments})
    async function verify(current,id){
      const {s}=current,meta=s.attachments.mapFaceChroma
      if(meta?.id!==id||meta.width!==size||meta.height!==size||(meta.chart??'original')!==chart||
         (s.look.mapFaceChromaStrength??100)!==100)throw Error('Reopened chroma attachment changed.')
      const actual=new Uint8Array(await getAsset(id))
      if(actual.length!==atlas.png.length||!actual.every((b,j)=>b===atlas.png[j]))throw Error('Reopened PNG bytes changed.')
      const look={...s.look},attachments={...s.attachments}
      delete attachments.mapFaceChroma
      if(prior===undefined)delete look.mapFaceChromaStrength
      else look.mapFaceChromaStrength=prior
      if(JSON.stringify(base)!==JSON.stringify({look,attachments}))throw Error('Unrelated appearance changed while reopening.')
      const now=reviewFrame(current,'head')
      const fresh=await hashes({...current,s:{...s,look,attachments}},now,files.front,files.side)
      checkCalibration(lab,fresh)
      const scene=await nativeScene(current,now)
      try{
        const uniforms=scene.overrides.uniforms,slot=uniforms.customFaceChroma?.value
        const tex=uniforms.customLayers?.value,image=tex?.image
        if(!slot||slot.x<0||slot.y!==1||!tex.isDataArrayTexture||image.width!==size||
           image.height!==size||image.depth<=slot.x||tex.flipY||tex.colorSpace!=='')
          throw Error('Missing native linear chroma tile.')
        const packed=packFaceChroma(atlas.rgba.slice())
        if(!packed.every((b,j)=>b===image.data[j+slot.x*packed.length]))throw Error('Packed chroma bytes changed during readback.')
        const validation={activeLayer:slot.x,shaderBytes:packed.length}
        if(normal){
          const active=normalStatus(scene.overrides,s,scene.scatterPass)
          if(JSON.stringify(normal)!==JSON.stringify(active))throw Error('The original normal or scatter setting changed.')
        }
        const cameras=[lab.front.camera,lab.left.camera]
        const rendered=scene.draw(settings,lab.front,{cameras})
        const disabled=scene.draw(settings,lab.front,{cameras,withoutChroma:true})
        validation.disabled=disabled.map((p,i)=>parityStats(p,i?lab.left.render:lab.front.render))
        if(validation.disabled.some(d=>d.meanByte>.35||d.changedFraction>.005))throw Error('Disabling chroma did not restore the calibrated appearance.')
        for(const [name,solution] of Object.entries(solutions))validation[name]=await solution.verify(rendered)
        validation.pass=Object.keys(solutions).every(k=>validation[k]?.pass===true)
        report.validation=validation
        return {report,proof:validation.pass?chromaProof(lab,disabled,rendered):null}
      }finally{scene.dispose()}
    }
    return {report,png:encode(atlas.png),verify}
  })
}
