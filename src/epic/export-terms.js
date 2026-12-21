// End-user downloads only. Local saves and checkpoints never pass through here.
const agreementKey='humanoit.export.character.2026-12-10'
// Only fixed local text can enter the consent dialog. File names and project
// metadata never become markup.
const contents=new Map([
  ['obj','This OBJ contains Epic character geometry. Fitting a custom mesh changes its shape and keeps the template topology.'],
  ['glb','This GLB includes Epic character geometry, rig data and materials.'],
  ['animation','This animation GLB includes Epic body and face geometry and rig data.'],
  ['game','This game GLB uses Epic geometry and rig data, even with a reduced skeleton.'],
  ['templates','These OBJ templates contain Epic geometry and UVs.'],
  ['bodyState','This body record contains adjustments for the Epic body and skeleton.'],
  ['faceState','This face record contains adjustments for the Epic face.'],
  ['maps','These maps can include Epic face and body textures.'],
  ['faceMaps','These maps can include Epic face textures.'],
  ['faceCurves','These curves include bindings to the fitted character and can include Epic eyelash data.'],
  ['assembly','This assembly includes Epic geometry, rig data and editing records.']
])
export function createExportConsent(){
  return createExportNotice(agreementKey,'Character package terms',kind=>`
      <p>${contents.get(kind)??'Character exports can include meshes, rig data, textures or hair from Epic Games.'}</p>
      <p>Review the <a href="./licenses/Unreal-Engine.txt" target="_blank" rel="noopener">publisher agreement</a> (December 10, 2026).</p>
      <p>By selecting “I agree and download”, I accept that agreement, including applicable royalty obligations,
      for this and subsequent covered exports. I have authority to agree for any organization I represent.</p>
      <p><a href="./licenses/index.html#exports" target="_blank" rel="noopener">Other asset terms and credits</a></p>`)
}

// Each notice uses its own versioned key and fixed, application-owned text.
export function createExportNotice(key,title,content){
  let accepted=false,pending
  return function confirmExport(kind){
    if(accepted)return true
    try{if(sessionStorage.getItem(key)==='accepted')return true}catch{}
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
