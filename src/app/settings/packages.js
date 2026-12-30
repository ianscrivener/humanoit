import {loopback,hasConversion} from '../../character/compatibility.js'
import {nativeTemplates,templateFittingRecord} from '../../character/components.js'
import {directLibrary} from '../../platform/library-cache.js'
import {contentLibrary} from './content.js'
import {libraryRoute} from '../../../services/content-catalog.mjs'
import {groups,models} from '../../../services/package-catalog.mjs'
import {packageStatus,nativePack} from '../../platform/packages.js'
import {web} from '../../platform/host.js'
import {currentCompanion} from '../../platform/companion.js'
import {hairSetup} from '../../hair-studio/setup.js'
import {attr,button,div,h,info,span} from '../ui.js'

export function packagesPage(ctx){
  const lifetime=new AbortController(),{signal}=lifetime
  const status=attr(info(''),{role:'status'})
  const hair=hairSetup(signal)
  if(directLibrary){
    const library=contentLibrary(signal,true)
    const atlas=web&&button('Set up with Companion',async()=>{
      atlas.disabled=true
      try{
        const {characterSetup}=await import('../character-setup.js')
        const result=await characterSetup({addon:'lowerLeg'})
        if(result?.verified.includes('lowerLeg'))status.textContent='Lower leg anatomy verified. Open Calf or choose Retry atlas.'
      }catch(error){status.textContent=error.message}
      finally{atlas.disabled=false}
    },'Download','secondary')
    const content=div('package-list',
      info('Character files, library items, photo landmarks and anatomy download on demand and are cached in this browser.'),
      library.element,loopback?migrationStatus(ctx?.runtime?.root):null,
      web&&[h('h3','package-section','Lower leg anatomy'),
        div('setting-row',info('Feet → Calf uses the browser library first. If unavailable, you can install a local copy with Companion.'),atlas),status],
      h('h3','package-section','Native jobs'),
      info('Use Companion settings to set up portrait hair generation and cloth simulation. Voice baking also needs local speech models and a face mapping.'),
      hair.card,attr(h('a','','Licenses and credits'),{href:'./licenses/index.html',target:'_blank',rel:'noopener noreferrer'}))
    return {id:'packages',title:'Packages',scope:'This browser',fields:[],content,
      aliases:'local assets models hair SAFE-Hair face pose MediaPipe skin footsie feet standing anatomy lower leg calf jewelry accessories',
      load:()=>{if(web&&currentCompanion()?.connected)return hair.load()},dispose:()=>lifetime.abort()}
  }
  const list=h('ul','package-inventory')
  const referenceOnly=web&&!nativePack()
  const library=contentLibrary(signal,referenceOnly)
  const prepare=button(referenceOnly?'Set up reference photos':'Set up editor files',async()=>{
    prepare.disabled=true
    try{
      const {characterSetup}=await import('../character-setup.js')
      const result=await characterSetup({referenceOnly})
      await load()
      if(result?.installed&&result.ready)status.textContent='Save and reopen this workspace to use the new files.'
    }catch(error){status.textContent=error.message}
    finally{prepare.disabled=false}
  },'Download','secondary')
  const content=div('package-list',
    div('setting-row',info(referenceOnly?'Character files come from your selected folder. Reopen with Companion to download them.':
      'Download missing files together on this computer.'),prepare),
    status,library.element,h('h3','package-section','External packages'),list,
    h('h3','package-section','Portrait hair'),hair.card,
    web&&!currentCompanion()?.connected?info('Connect Companion to check setup.'):null,
    h('h3','package-section','Native jobs'),
    info('Voice requires the licensed Speech models and mapping. Cloth uses the separate NeDO setup. '+
      (web?'Test them in Companion settings.':'See the Companion guide in docs/companion.md.')),
    h('a','','Licenses and credits'))
  attr(content.lastChild,{href:'./licenses/index.html',target:'_blank',rel:'noopener'})
  const row=(title,ready,absent='Missing')=>h('li','',span('',title),
    span(ready?'package-ready':'hint',ready?'Installed':ready===false?absent:'Unchecked'))
  async function load(){
    if(signal.aborted)return
    try{
      status.textContent=''
      const data=await packageStatus(signal)
      if(signal.aborted)return
      await library.load(data)
      list.replaceChildren(...Object.entries(groups).filter(([,item])=>item.route!==libraryRoute).map(([id,item])=>{
        const record=data?.groups[id]
        // Decorative thumbnails aren't needed for a functioning installation.
        const missing=record?.missing.filter(key=>!key.startsWith('Runtime/thumbs/'))
        if(id==='textiles'&&missing?.length)
          return h('li','',h('details','',h('summary','',item.title+' · Optional'),
            info(item.use+' Place the nine verified PNGs in Addons/textiles under your private pack. The clothes also work without them.')))
        return row(item.title,missing&&missing.length===0,['skin','athletic','momentum','stockings','lowerLeg'].includes(id)?'Optional':'Missing')
      }),...Object.entries(models).map(([id,item])=>row(item.title,data?.installed?.includes(id))))
      if(!web||currentCompanion()?.connected){
        if(web&&!currentCompanion().enabled('hair'))await currentCompanion().checkNative(signal,['hair'])
        await hair.load()
      }
    }catch(e){if(!signal.aborted)status.textContent=e.message}
  }
  if(web)window.addEventListener('humanoit-companion-disconnected',()=>{if(content.isConnected&&!content.closest('[hidden]'))load()},{signal})
  return {id:'packages',title:'Packages',scope:'This computer',fields:[],content,load,dispose:()=>lifetime.abort(),
    aliases:'install local assets models MetaHuman hair SAFE-Hair face pose MediaPipe stockings skin momentum clothing footsie feet standing anatomy textiles jewelry accessories rings anklets'}
}

function migrationStatus(body){
  const groups=[
    ['Face records',['normals']],
    ...(templateFittingRecord(body)?[['Template fitting',nativeTemplates?['samples','passes']:['samples','layout-combined','passes']]]:[]),
    ['Momentum',['body/momentum.fmr','studio/momentum.skin','studio/momentum.ao'].map(k=>'Addons/'+k)],
    ['Stockings',['contact.txt','stocking-folds.png','stocking-weave.png','stocking-tears.bin'].map(k=>'Addons/stockings/'+k)],
    ['After Hours','canvas crepe denim flannel fleece jersey leather wool woven'.split(' ').map(k=>'Addons/textiles/'+k+'.png')]
  ]
  const missing=groups.filter(([,keys])=>!keys.every(hasConversion)).map(([name])=>name)
  if(missing.length===groups.length)return null
  return div('package-list',h('h3','package-section','Optional local resources'),
    info(missing.length?['Unavailable extras',...missing].join(' · '):'Local compatibility files are ready.'),
    missing.length?info('Open saved characters normally. To restore optional resources from a previous installation, run npm run projects:migrate and restart the preview.'):null)
}
