import {editableFace,isCharacterFile,writeCharacterFile,writeRecords} from '../epic/package-writer.js'
import {epicExportNotice} from '../epic/export-terms.js'
import {confirmExport} from './download.js'
import {characterNotice,usesCharacterPackage} from '../character/export-source.js'
import {confirmHairExport,exportGroom,includeHairNotice} from '../hair-studio/export-terms.js'
import {isRigged} from '../rig/schema.js'
import {skinExportBlock} from '../clothing/own-skin.js'
import {boneNames} from '../rig/bone-names.js'
import {preference} from './preferences.js'
import {download,slug} from './ui.js'
import {assemblyProjectFiles} from './storage.js'
import {zipSync,strToU8} from 'fflate'
import {capture} from './photo.js'
import {hasConversion} from '../character/compatibility.js'
const jsonOnly=()=>import.meta.env?.HUMANOIT_PROFILE_ONLY&&!hasConversion('normals')
import {measurementRows} from './measurement-report.js'
import {faceCapabilities} from '../studio/face-capabilities.js'
const quote=v=>'"'+String(v??'').replaceAll('"','""')+'"'
function wardrobeNote({included,omitted}){
  const names=items=>items.map(({name,type,inactiveMarks:n})=>{
    const label=(name||type).replace(/[\r\n]/g,' ')
    return n?label+' ('+n+' inactive damage '+(n===1?'mark':'marks')+')':label
  }).join(', ')
  const lines=[]
  if(included.length)lines.push('Included '+names(included)+'.')
  if(omitted.length)lines.push('Omitted '+names(omitted)+'. No visible mesh.')
  return lines.join(' ')
}
export function measurements(ctx){
  const rows=[['Group','Measurement','Unit','Target','Fitted','With sculpt','Minimum target','Maximum target','Read only']]
  for(const row of measurementRows(ctx))
    rows.push([row.group,row.label,row.unit,row.target,row.fitted,row.value,row.min,row.max,row.readOnly])
  return rows.map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n'
}

// The editor accepts projects up to 256 MB. Two GLBs plus facial curves
// can cross that limit even when the editable project itself is small.
// Pack only the already-filtered assembly files. Leave room for ZIP headers,
// the text guide and compression overhead when estimating the outer size.
export function placeAssemblyProject(files,project){
  if(!project['project.json'])return
  const size=[...Object.values(files),...Object.values(project)]
    .reduce((sum,item)=>sum+(Array.isArray(item)?item[0]:item).byteLength,0)
  if(size>255e6)files['character.humanoit']=zipSync(project,{level:1})
  else Object.assign(files,project)
}

export async function exportAsset(ctx,kind,save=download,{names=preference('boneNames'),textures=true,hair,cards,version='1.0',author}={}){
  const vrm=kind==='vrm'?{version,author}:undefined
  if(!isCharacterFile(kind)&&!['glb','obj','assembly','animation','game','vrm','csv','maps','faceMaps','faceCurves'].includes(kind))
    throw Error('Unsupported export format.')
  const blocked=skinExportBlock(ctx.s.wardrobe?.items,kind)
  if(blocked)throw Error(blocked)
  const notice=characterNotice(ctx.runtime?.root,ctx.s,kind)
  if(notice&&!await confirmExport(notice))return false
  const studio=ctx.stage?.figure?.studio
  if(!await confirmHairExport(exportGroom(ctx.s.look,studio,kind),studio?.asset,studio?.assetId))return false
  // Pass the decision through to the downloader. A .zip or .glb suffix
  // alone cannot identify which character resources the exporter used.
  const deliver=(bytes,name,type)=>save(bytes,name,type,{covered:!!notice,kind:notice})
  const write=()=>exportStill(ctx,kind,deliver,names,textures,hair,cards,vrm)
  const run=()=>ctx.eyes?ctx.eyes.still(write):write()
  const inspecting=ctx.model?.head?.inspectTeeth||ctx.drawnDentalPose
  const restoreGroom=ctx.groomInspection?.suspend()
  try{
    if(inspecting){ctx.suspendDental=true;ctx.draw()}
    return await (ctx.motion?ctx.motion.still(run):run())
  }finally{
    restoreGroom?.()
    if(inspecting){ctx.suspendDental=false;ctx.draw();ctx.repaint()}
  }
}
async function exportStill(ctx,kind,download,names,textures,hair,cards,vrm){
  const options=exportOptions(ctx)
  const {s,name,clothing,posedOptions,animationReport,reports}=options
  if(kind==='animation'||kind==='game'||vrm){
    const {exportAnimation,exportGame}=await import('../rig/local.js')
    const bytes=kind==='game'||vrm?await exportGame(ctx,name,animationReport,{profile:vrm?'godot':boneNames[names].profile,textures,hair,cards,vrm}):
      await exportAnimation(ctx,name,animationReport,undefined,{textures})
    if(clothing)ctx.notify(wardrobeNote(reports.animation)+(reports.animation.included.length?' Live cloth and skin response stay in Humanoit.':''))
    if(vrm)return download(bytes,name+'-'+vrm.version+'.vrm','model/gltf-binary')
    return download(bytes,name+'-'+kind+'.glb','model/gltf-binary')
  }
  if(isCharacterFile(kind)){
    const file=await writeCharacterFile(ctx,kind)
    return download(file.bytes,name+file.suffix,file.type)
  }
  if(kind==='csv')return download(measurements(ctx),name+'.csv','text/csv')
  if(kind==='faceCurves'){
    const {faceCurveFiles}=await import('../studio/face-curves.js')
    const files=await faceCurveFiles(ctx.stage,'posed',s)
    if(!files['groom.abc'])ctx.notify('No exposed facial hairs. The archive contains the follicle report.')
    return download(zipSync(files,{level:1}),name+'-face-curves.zip','application/zip')
  }
  if(kind==='maps'||kind==='faceMaps'){
    const {textureBundle}=await import('../studio/material-export.js')
    const zip=await textureBundle(ctx.stage,ctx.resolution||2048,{state:s,faceOnly:kind==='faceMaps',
      progress:label=>ctx.dom.busy.textContent=label})
    return download(zip,name+(kind==='faceMaps'?'-face-maps':'-materials')+'.zip','application/zip')
  }
  const {glb,obj}=await import('../studio/rig-export.js')
  const {withBakedHair}=await import('../hair-studio/bake.js')
  return withBakedHair(ctx,async()=>{
    if(kind==='obj')return download(await obj(ctx.stage,name,s),name+'.obj','text/plain')
    if(kind==='assembly'){
      const {archive,hasProject,nested}=await packAssembly(ctx,options)
      const saved=await download(archive,name+'-assembly.zip','application/zip')
      if(saved&&nested)ctx.notify('Large assembly exported. Extract character.humanoit to reopen the editable shape.')
      else if(saved&&archive.byteLength>256e6)ctx.notify('Assembly exceeds the editor’s import size. Save the editable project separately.')
      else if(saved&&!hasProject)ctx.notify('Assembly exported. Save the editable project separately to keep imported sources.')
      return saved
    }
    const bytes=await glb(ctx.stage,name,ctx.resolution,null,{...posedOptions,textures})
    if(clothing)ctx.notify(wardrobeNote(reports.posed)+' Posed bind. Live cloth and skin response stay in Humanoit.')
    return download(bytes,name+'.glb','model/gltf-binary')
  })
}

function exportOptions(ctx){
  const {s}=ctx
  const name=slug(s.name)
  const clothing=s.look.clothing!==false&&(s.wardrobe?.items.some(item=>item.visible!==false)||
    ['outer','bottom','head'].some(k=>s.look[k]&&s.look[k]!=='none'))
  const reports={}
  const posedOptions={state:s,onGarments:report=>{reports.posed=report}}
  const animationReport=report=>{reports.animation=report}
  return {s,name,clothing,posedOptions,animationReport,reports}
}

// Build the archive from the current still scene. The public entry point
// owns export permissions, suspending the preview and initiating the save.
export async function packAssembly(ctx,options=exportOptions(ctx)){
  const {s,name,clothing,posedOptions,animationReport,reports}=options
  const {glb}=await import('../studio/rig-export.js')
  const state=ctx.snapshot(true)
  const project=await assemblyProjectFiles(state)
  const files={
    'measurements.csv':strToU8(measurements(ctx)),
    'preview.png':new Uint8Array(await (await capture(ctx)).arrayBuffer()),
    'character.glb':await glb(ctx.stage,name,ctx.resolution,null,posedOptions)
  }
  includeHairNotice(files,state.look?.groom,ctx.stage.figure.studio?.asset,ctx.stage.figure.studio?.assetId)
  const curves=s.look.faceFidelity===true&&!['bake','none'].includes(s.look.fiberOutput)
  if(s.look.faceFidelity===true)files['FaceFidelity.json']=strToU8(JSON.stringify(faceCapabilities(s.look,'assembly'),null,2))
  async function addCurves(bind){
    const {faceCurveFiles}=await import('../studio/face-curves.js')
    const folder=bind==='neutral'?'animation':'character'
    for(const [key,bytes] of Object.entries(await faceCurveFiles(ctx.stage,bind,s)))
      files['FaceHair/'+folder+'/'+key]=[bytes,{level:1}]
  }
  if(curves)await addCurves('posed')
  if(isRigged(s)){
    const {exportAnimation}=await import('../rig/local.js')
    files['animation.glb']=await exportAnimation(ctx,name,animationReport,curves?()=>addCurves('neutral'):undefined)
    if(s.look.faceFidelity===true&&s.look.skinMotion!==false){
      const {chunks}=await import('../rig/sparse.js')
      if(chunks(files['animation.glb']).json.asset.extras?.faceSkin){
        const {default:helper}=await import('../rig/face-skin.js?raw')
        files['three/face-skin.js']=strToU8(helper)
      }
    }
    if(s.look.faceFidelity===true&&s.rig.options?.mixExport&&Object.values(s.rig.options.poseMix??{}).some(Boolean)){
      const {default:helper}=await import('../rig/pose-mix.js?raw')
      files['three/pose-mix.js']=strToU8(helper)
    }
    if(s.look.faceFidelity===true&&s.rig.options?.poseSamples){
      const {default:helper}=await import('../rig/pose-grid.js?raw')
      files['three/pose-grid.js']=strToU8(helper)
    }
    if(s.look.faceFidelity===true&&s.look.fiberOutput!=='none'){
      const {default:helper}=await import('../rig/face-attachments.js?raw')
      files['three/face-attachments.js']=strToU8(helper)
    }
    if(s.rig.options?.multi){
      const {default:adapter}=await import('../rig/influences.js?raw')
      files['three/influences.js']=strToU8(adapter)
    }
  }
  const {posed,animation}=reports
  const records=await writeRecords(ctx,jsonOnly()?['body']:undefined)
  files['state/'+name+'.body']=records.body
  if(jsonOnly())files['state/'+name+'.face.json']=(await editableFace(ctx)).bytes
  else files['state/'+name+'.face']=records.face
  if(curves)placeAssemblyProject(files,project)
  else Object.assign(files,project)
  files['README.txt']=strToU8([
    s.name,'',
    files['character.humanoit']?'Extract character.humanoit and open it to edit the shape. Rebuild the animation rig in Pose if needed.':
    files['project.json']?'Open this ZIP in Humanoit to edit the shape. Rebuild the animation rig in Pose if needed.':
      'Keep the original Humanoit project to edit this imported identity. Its source files are excluded from this assembly.',
    'character.glb is a Y-up rig in metres. The visible pose is its bind pose.',
    'It has four influences per vertex and a texture atlas. Pose corrections are baked at the current pose.',
    ...(curves?['FaceHair/ contains editable facial curves and root bindings for each matching GLB.',
      'When rendering the complete curves, hide the corresponding GLB meshes. For Hybrid, replace the composite with clean skin from Face textures.']:[]),
    ...(clothing?['character.glb wardrobe · '+wardrobeNote(posed),
      'Posed garments use the committed drape, approximate skin weights and standard materials.',
      'Stocking maps carry committed damage. Live tears, fabric highlights, cloth motion and skin response stay in Humanoit.']:[]),
    ...(isRigged(s)?['animation.glb uses a neutral bind and 1,185 joints. Use expression shapes separately from joint animation.',
      ...(files['three/face-skin.js']?['For live expression materials import bindFaceSkin from three/face-skin.js. After other material adapters call const skin = await bindFaceSkin(gltf).',
        'After each animation mixer update call skin() for expression shapes or skin.at(clip.name, action.time) for recorded joint motion.',
        'Call skin({mouthSmileLeft: 0.8, eyeSquintLeft: 0.6}) for manual input, skin({}) to reset, skin.dispose() before releasing the model.',
        'The adapter needs Three.js WebGL 2 and DecompressionStream. Standard viewers display neutral maps. Combined detail approximates the live editor.']:[]),
      ...(files['three/pose-mix.js']?['Play Expression mix alone or import bindPoseMix from three/pose-mix.js.',
        'At rest call const pose = bindPoseMix(gltf.scene). Send pose(pose.reference) or your own map of expression strengths.',
        'Use pose({}) to reset. Missing joints on reduced rigs are listed in pose.missing.']:[]),
      ...(files['three/pose-grid.js']?['For sampled expressions import bindPoseGrid from three/pose-grid.js and call const pose = bindPoseGrid(gltf.scene).',
        'Call pose('+s.rig.options.poseSamples.join(', ')+') with strengths from 0 to 1. Use pose(0, 0) to release the samples.']:[]),
      ...(files['three/face-attachments.js']?['Keep FaceRoot_ morph weights with their own motion clip. Reset them for other motion.',
        'For per-frame attachment, enable multi-weight skin first if selected. Import attachFaceHair from three/face-attachments.js.',
        ...(curves?['Parse FaceHair/animation/bindings.json as bindings.', 'const hair = attachFaceHair(gltf.scene, bindings)']:
          ['For separate lashes on baked skin, use the embedded bindings.', 'const hair = attachFaceHair(gltf.scene)']),
        'After every mixer update call hair.update() before rendering. Call hair.dispose() to restore the original geometry.']:[]),
      ...(clothing?['animation.glb wardrobe · '+wardrobeNote(animation)]:[]),
      ...(animation?.included.length?['Clothing shares the body skeleton. Extreme poses may need corrective shapes.']:[]),
      s.rig.options?.multi?'Multi-weight GLB. Call enableFullSkin(gltf.scene) from three/influences.js after loading in Three.js.':'The portable GLB fits four influences per vertex.']:[]),
    jsonOnly()?
      'Import the .body and .face.json files in state/ separately to transfer the body or face.':
      'state/ contains the two Creator records. Import them independently to transfer the body or face.',
    'The preview image shows the studio camera at export time.',
    ...(usesCharacterPackage(ctx.runtime.root,s,'assembly')?epicExportNotice:[])
  ].join('\n'))
  const archive=zipSync(files,{level:0})
  return {archive,nested:!!files['character.humanoit'],hasProject:!!files['project.json']}
}
