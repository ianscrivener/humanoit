import {directLibrary} from '../../platform/library-cache.js'
import {libraryItems} from '../../../services/content-catalog.mjs'
import {localFacePackages} from '../../content/character-library.js'
import {accessorySettings} from './accessories.js'
import {loadAccessories} from '../../content/accessory-library.js'
import {starter} from '../../content/starter.js'
import '../community-share.css'
import {communityRepository} from '../../content/community.js'
import {communityAccessories,communityCharacterCount,communityCharacters,communityFeet,communityHands} from '../community.js'
import {currentCompanion} from '../../platform/companion.js'
import {libraryStatus,markLibrarySeen} from '../../platform/content.js'
import {packageSize,terms,transferPackage} from '../package-install.js'
import {attr,button,div,h,info,span} from '../ui.js'

function updateGuide(signal){
  const body=div(''),guide=h('details','content-package',h('summary','','How to update Companion'),
    info('Save your work. In the terminal running Companion, press Ctrl+C. Run the current installer below, then reopen Packages. Your downloaded files stay on this computer.'),body)
  guide.hidden=true
  guide.ontoggle=async()=>{
    if(!guide.open||body.childNodes.length)return
    body.append(info('Checking the installer…'))
    try{
      const [{commandPanel},{install}]=await Promise.all([
        import('../companion-dialog.js'),currentCompanion().installer()
      ])
      if(!signal.aborted)body.replaceChildren(commandPanel(install,{update:true}))
    }catch{body.replaceChildren(info('Could not load the installer. Reload the editor to try again.'))}
  }
  return guide
}

function downloadRow(item,signal,folder){
  const status=attr(span('hint','Unchecked'),{role:'status'})
  const action=button('Download',install,'Download','secondary')
  action.hidden=true
  const element=div('content-package',
    div('library-heading',span('',item.title+' · v'+item.version),status),
    info(item.use),div('library-action',span('hint',packageSize(item.bytes),' · ',terms(item)),action))
  let generation=0
  async function install(){
    action.disabled=true
    const attempt=++generation
    try{
      status.textContent='Downloading…'
      await transferPackage(item,item.route,signal,(bytes=0)=>{
        if(attempt===generation)status.textContent=bytes===item.bytes?'Verifying…':Math.floor(bytes*100/item.bytes)+'%'
      })
      await check()
    }catch(error){
      if(attempt===generation&&!signal.aborted)status.textContent=error.message
    }finally{action.disabled=false}
  }
  async function check(data){
    const attempt=++generation
    action.hidden=true
    status.className='hint'
    try{
      if(folder){
        const found=data?.groups?.[item.id]?.missing.length===0
        if(found&&item.kind==='accessories')await loadAccessories(item,signal)
        status.textContent=found?'In folder':'Missing in folder'
        return
      }
      const state=await libraryStatus(item,signal)
      if(state==='installed'&&item.kind==='accessories')await loadAccessories(item,signal)
      if(signal.aborted||generation!==attempt)return
      status.textContent={installed:'Verified',missing:item.distributable?'Optional':'Local import only',upgrade:'Update Companion',offline:'Connect Companion'}[state]
      if(state==='installed')status.className='package-ready'
      action.hidden=!item.distributable||state!=='missing'
    }catch(error){
      if(attempt===generation&&!signal.aborted)status.textContent=error.message
    }
  }
  return {element,check}
}

// Merged presets ship inside the editor. Credit each author next to the name.
function communityContents(){
  const credit=list=>list.map(({name,title,author})=>(name??title)+(author?' by '+author:'')).join(', ')
  const count=communityHands.length+communityFeet.length+communityAccessories.length+communityCharacterCount
  const element=h('details','content-package',
    h('summary','','Community presets · '+count,span('package-ready','Included')),
    !count&&info('No community presets yet.'),
    !!communityHands.length&&info('Hands · '+credit(communityHands)),
    !!communityFeet.length&&info('Feet · '+credit(communityFeet)),
    !!communityAccessories.length&&info('Accessories · '+credit(communityAccessories)))
  if(communityCharacterCount)communityCharacters().then(items=>element.append(info('Characters · '+credit(items))))
  element.append(attr(h('a','','Add yours'),{href:communityRepository+'/blob/dev/community/README.md',target:'_blank',rel:'noopener'}))
  return element
}

export function contentLibrary(signal,folder){
  const contents=h('details','content-package',
    h('summary','',starter.title+' · v'+starter.revision,span('package-ready','Included')),
    info('Body · '+starter.bodies.map(b=>b.name).join(', ')),
    info('Face · '+starter.faces.map(f=>f.label).join(', ')),
    info('Hands · '+starter.hands.map(f=>f.name).join(', ')),
    info('Feet · '+starter.feet.map(f=>f.name).join(', ')),
    info('Clothing · '+starter.garments.map(g=>g.name).join(', ')))
  const community=communityContents()
  if(directLibrary)return {element:div('content-library',h('h3','package-section','Humanoit Content Library'),
    contents,community,accessorySettings(signal))}
  const rows=[...libraryItems,...localFacePackages].map(item=>downloadRow(item,signal,folder))
  const guide=updateGuide(signal)
  const element=div('content-library',h('h3','package-section','Humanoit Content Library'),
    contents,community,rows.map(row=>row.element),guide,accessorySettings(signal))
  async function load(data){
    guide.hidden=folder||!currentCompanion()?.connected||currentCompanion().services.packages?.updates==='standalone'
    if(!folder&&element.isConnected&&!element.closest('[hidden]'))markLibrarySeen()
    await Promise.all(rows.map(row=>row.check(data)))
  }
  return {element,load}
}
