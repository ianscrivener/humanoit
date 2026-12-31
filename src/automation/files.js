import {CommandError} from './errors.js'
import {projectStore} from '../app/project-catalog.js'
import {isRigged} from '../rig/modes.js'
import {validAsset} from '../platform/project-file.js'
import {skinExportBlock} from '../clothing/own-skin.js'

export async function run(ctx,name,args,{signal,progress,guard}){
  signal.throwIfAborted()
  if(!projectStore||projectStore.connected===false)
    throw new CommandError('Choose and authorize a Projects folder in Open or Save As, or set HUMANOIT_PROJECTS for Companion.')
  const folderId=projectStore.id
  const current=()=>ctx.origin.folderId===folderId?ctx.origin.file??null:null
  switch(name){
    case 'humanoit_import_beard_fit':{
      const {importBeard}=await import('./import-beard.js')
      const {groomRevision,forgetBrushView}=await import('./face-groom.js')
      guard()
      if(ctx.s.engine!=='epic'||!ctx.body?.head||!ctx.model?.head)throw new CommandError('Choose a character with a fitted face.')
      const result=await importBeard(ctx,args,guard,groomRevision)
      if(result.applied)forgetBrushView(ctx)
      return result
    }
    case 'humanoit_list_projects':{
      const rows=await projectStore.list()
      const start=args.offset??0,end=start+100
      return {files:rows.map(row=>row.file).sort().slice(start,end),
        nextOffset:end<rows.length?end:null,current:current()}
    }
    case 'humanoit_open_project':{
      progress('Opening project…')
      const opened=await ctx.files.open({file:args.name,folderId},signal)
      if(!opened||current()!==args.name)throw new CommandError('Could not open this file. Check the project list and any editor warnings.')
      return {file:current()}
    }
    case 'humanoit_save_project':{
      if(args.expectedFile!==undefined&&current()!==args.expectedFile)
        throw new CommandError('The active project changed. Nothing was saved. Verify the working copy with humanoit_list_projects.')
      if(!args.name&&(!current()?.endsWith('.humanoit')||!ctx.origin.version))
        throw new CommandError('Supply a new name to save this document as a .humanoit project.')
      if(args.mode&&(!args.expectedFile?.endsWith('.humanoit')||!ctx.origin.version||
        (args.mode==='checkpoint')!==!!args.name))throw new CommandError('Verify the active working file and save mode.')
      progress(args.mode==='autosave'?'Checking project recovery…':'Saving project…')
      try{
        if(args.mode==='autosave'){
          const status=await ctx.files.queueSave(signal)
          return {file:args.expectedFile,status}
        }
        if(args.mode==='checkpoint'){
          await ctx.files.checkpoint(args.name,signal)
          return {file:args.name+'.humanoit',status:'saved'}
        }
        await ctx.files.saveProject(args.name,signal)
        if(args.mode==='flush')return {file:args.expectedFile,status:'saved'}
      }
      catch(e){
        if(e.status===409)throw new CommandError('That name is taken or the file changed on disk. Save As with a new name.')
        if(args.mode==='autosave')throw new CommandError('Autosave could not be verified. Check the working file and flush before continuing.')
        throw new CommandError('Could not save. Check folder permissions and editor warnings.')
      }
      return {file:current()}
    }
    case 'humanoit_export':return exportGlb(ctx,args,folderId,signal,progress)
    default:throw new CommandError('Unknown file operation.')
  }
}

async function exportGlb(ctx,{preset,name,textureSize=ctx.resolution,textures,boneNames,hair,cards},folderId,signal,progress){
  const blocked=skinExportBlock(ctx.s.wardrobe?.items,preset==='rigged'?'glb':preset)
  if(blocked)throw new CommandError(blocked)
  if(preset!=='rigged'&&ctx.s.engine!=='epic')
    throw new CommandError('This character supports the rigged preset only.')
  if(preset==='animation'&&!isRigged(ctx.s))
    throw new CommandError('Build the animation rig in Pose → Rigging first.')
  const {pendingExportTerms}=await import('../app/download.js')
  signal.throwIfAborted()
  const terms=pendingExportTerms(ctx,preset==='rigged'?'glb':preset)
  if(terms.length){
    // Show the first notice without waiting, so MCP can report the blocker immediately.
    terms[0]()
    throw new CommandError(`Accept the ${terms.map(term=>term.title).join(' and ')} in the editor, then retry.`)
  }
  const result=await ctx.task('Preparing GLB export…',async()=>{
    const {exportAsset}=await import('../app/export.js')
    signal.throwIfAborted()
    const resolution=ctx.resolution
    try{
      ctx.resolution=textureSize
      progress('Preparing GLB…')
      return await exportAsset(ctx,preset==='rigged'?'glb':preset,async(data,suggested)=>{
        const file=name?name+'.glb':suggested
        if(!validAsset(file)||!file.endsWith('.glb'))throw new CommandError('Supply a valid export name.')
        const bytes=data instanceof Uint8Array?data:new Uint8Array(data)
        signal.throwIfAborted()
        progress('Writing GLB to Projects…')
        const saved=await projectStore.saveGlb(file,bytes,folderId,signal)
        if(saved.file!==file||!saved.version)throw Error('Could not verify GLB.')
        ctx.notify('Exported '+file+' to Projects.')
        return {file,bytes:bytes.byteLength,preset,...(textures==='none'?{textures}:{textureSize}),...(hair&&{hair}),...(cards&&{cards})}
      },{names:boneNames,textures:textures!=='none',hair,cards})
    }catch(error){
      if(error instanceof CommandError)return error
      if(error.status===409)return new CommandError('Choose a new export name. Existing files are never replaced.')
      if(error.status===413)return new CommandError('GLB exceeds 256 MB. Reduce the texture size.')
      throw error
    }finally{ctx.resolution=resolution}
  })
  if(result instanceof CommandError)throw result
  if(result===false)throw new CommandError('Export cancelled in the editor.')
  if(!result)throw new CommandError('Could not export the GLB. Check editor warnings.')
  return result
}
