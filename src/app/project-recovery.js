import {unzipSync,strFromU8} from 'fflate'
import {projectArchiveBudget,projectArchiveLimit} from '../platform/project-file.js'
import {recoverSources} from './legacy-project.js'
import {fingerprint} from '../state/source.js'
import {button,div,h,info,readFile} from './ui.js'

// Only read a sibling explicitly selected by the user. Validate the original
// rig signature, neutral settings and every attachment before using its data.
export async function recoverBundle(project,files,bytes){
  const budget=projectArchiveBudget(bytes)
  const parts=unzipSync(bytes,{filter:f=>{
    if(f.name!=='project.json'&&!/^assets\/[0-9a-f]{64}$/.test(f.name))return false
    budget(f)
    if(f.name==='project.json'&&f.originalSize>2700000)throw Error('Rigged copy exceeds the project size limit.')
    return true
  }})
  if(!parts['project.json'])throw Error('Choose a bundled rigged project.')
  const donor=JSON.parse(strFromU8(parts['project.json']))
  const state=await recoverSources(project,donor)
  const additions={}
  for(const source of [state.attachments.body,state.attachments.face]){
    if(!source)continue
    const name='assets/'+source.id
    if(!parts[name]||await fingerprint(parts[name])!==source.id)throw Error('The selected copy is missing valid rig data.')
    additions[name]=parts[name]
  }
  Object.assign(files,additions)
  return state
}

export function recoverWithCopy(project,files){
  return new Promise((resolve,reject)=>{
    const dialog=h('dialog','window package-window')
    const message=info('This project references a retired character without an embedded rig. Choose a rigged save of the same character with identical shape settings. Both originals will stay unchanged.')
    const pick=button('Choose rigged copy',async()=>{
      const file=await readFile('.forma,.ultrahuman,.humanoit')
      if(!file||!dialog.open)return
      pick.disabled=true
      try{
        if(file.size>projectArchiveLimit)throw Error('Choose a copy within the supported project archive limit.')
        const state=await recoverBundle(project,files,new Uint8Array(await file.arrayBuffer()))
        if(dialog.open){resolve(state);dialog.close()}
      }catch(error){message.textContent=error.message}
      finally{pick.disabled=false}
    },'FolderOpen','primary')
    dialog.append(div('modal-top',h('h2','','Recover older character')),div('modal-main',message),
      div('modal-bottom',button('Cancel',()=>dialog.close(),'','secondary'),pick))
    dialog.onclose=()=>{
      dialog.remove()
      reject(new DOMException('Recovery cancelled. The original is unchanged.','AbortError'))
    }
    dialog.onkeydown=e=>e.stopPropagation()
    document.body.append(dialog)
    dialog.showModal()
  })
}
