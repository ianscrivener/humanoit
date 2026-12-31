import {nativeTemplates} from '../character/components.js'

// End-user downloads only. Local saves and checkpoints never pass through here.
const agreementKey='humanoit.export.character.2026-12-10'
// Only fixed local text can enter the consent dialog. File names and project
// metadata never become markup.
export const sourceNotices=Object.freeze({
  voice:'This animation includes facial motion baked with the optional MetaHuman speech models.',
  speechTake:'The editable project contains a recording with facial motion baked using the optional MetaHuman speech models.',
  metaHumanPackage:'This character includes data imported from a MetaHuman package. Review the terms for your character and its assets before sharing an export.',
  attachedIdentity:'This character uses an attached DNA file or a saved legacy rig. Check the terms for that input before exporting.',
  legacyNormals:'Binary face exports use lower detail face records from the original character package.',
  legacyRelief:'The active body detail map comes from the original character package.'
})
const contents=new Map([
  ...Object.entries(sourceNotices),
  ['obj','This OBJ uses your fitted shape. Its mesh topology matches Epic’s character template.'],
  ['glb','This GLB includes your fitted shape and materials. Its mesh topology matches Epic’s template and it includes rig data from that template.'],
  ['animation','This animation GLB uses your fitted character. Its mesh topology matches Epic’s template and it includes rig data from that template.'],
  ['game','This game GLB uses your fitted character and includes rig data from Epic’s template, even with a reduced skeleton.'],
  ['vrm','This VRM avatar includes rig data from Epic’s template, even with a reduced skeleton.'],
  ['templates','These OBJ templates contain Epic geometry and UVs.'],
  ['bodyState','This body record stores your shape settings and adjustments to the skeleton from Epic’s template.'],
  ['faceState','This face record contains adjustments for the Epic face.'],
  ['maps','These maps can include Epic face and body textures.'],
  ['faceMaps','These maps can include Epic face textures.'],
  ['faceCurves','These curves include bindings to the fitted character and can include Epic eyelash data.'],
  ['assembly','This assembly includes your fitted character and editing records. Its mesh topology matches Epic’s template and it includes rig data from that template.']
])
// The fitted preview changes some edges and uses a separate chart. Its
// remaining connections and compatible control frames still overlap.
const fittedContents=new Map([
  ['obj','This OBJ uses your fitted shape. Most mesh connections follow Epic’s character template.'],
  ['glb','This GLB contains your fitted shape, rig data and materials. Most mesh connections and many joint relationships follow Epic’s character template.'],
  ['animation','This animation GLB contains your fitted character and motion. Most mesh connections and many joint relationships follow Epic’s character template.'],
  ['game','This game GLB uses your fitted character. The rig retains joint conventions from Epic’s template, including with a reduced skeleton.'],
  ['vrm','This VRM avatar retains joint conventions from Epic’s template, even with a reduced skeleton.'],
  ['templates','Humanoit generates these OBJ templates from your current fitted mesh and UVs. Most mesh connections follow Epic’s character template.'],
  ['bodyState','This body record stores your shape settings and adjustments to a compatible skeleton.'],
  ['faceState','This record stores your facial edits and compatible control bindings.'],
  ['faceCurves','These curves include bindings to the fitted face and may include eyelash data.'],
  ['assembly','This assembly includes your fitted character, rig data and editing records. Most mesh connections and many joint relationships follow Epic’s character template.']
])
export function createExportConsent(fitted=nativeTemplates){
  return createExportNotice(agreementKey,'Character package terms',kind=>`
      <p>${(fitted?fittedContents.get(kind):undefined)??contents.get(kind)??'Character exports can include meshes, rig data, textures or hair from Epic Games.'}</p>
      <p>Review the <a href="./licenses/Unreal-Engine.txt" target="_blank" rel="noopener">publisher agreement</a> (December 10, 2026).</p>
      <p>By selecting “I agree and download”, I accept that agreement, including applicable royalty obligations,
      for this and subsequent covered exports. I have authority to agree for any organization I represent.</p>
      <p><a href="./licenses/index.html#exports" target="_blank" rel="noopener">Other asset terms and credits</a></p>`)
}

// Each notice uses its own versioned key and fixed, application-owned text.
export function createExportNotice(key,title,content){
  let accepted=false,pending
  function confirmExport(kind){
    if(confirmExport.accepted())return true
    if(pending)return pending
    const dialog=document.createElement('dialog')
    dialog.className='license-dialog'
    dialog.setAttribute('aria-label',title)
    dialog.innerHTML=`
      <h2>${title}</h2>
      ${typeof content==='function'?content(kind):content}
      <form method="dialog">
        <button value="cancel" autofocus>Cancel</button>
        <button value="agree">I agree and download</button>
      </form>`
    document.body.append(dialog)
    dialog.showModal()
    pending=new Promise(resolve=>{
      dialog.onclose=()=>{
        accepted=dialog.returnValue==='agree'
        if(accepted)try{sessionStorage.setItem(key,'accepted')}catch{}
        dialog.remove()
        pending=null
        resolve(accepted)
      }
    })
    return pending
  }
  confirmExport.title=title
  confirmExport.accepted=()=>{
    if(accepted)return true
    try{return sessionStorage.getItem(key)==='accepted'}catch{return false}
  }
  return confirmExport
}

// Shared text for the existing README files in covered archives. Keep their
// entry names stable so existing importers and project files still work.
export const epicExportNotice=[
  '',
  'For assets from Epic Games, retain the applicable notices and review the publisher terms before sharing.',
  'https://www.unrealengine.com/eula/unrealengine',
  'Unreal® is a trademark or registered trademark of Epic Games, Inc. in the United States of America and elsewhere.',
  'Unreal® Engine, Copyright 1998 - 2026, Epic Games, Inc. All rights reserved.'
]
