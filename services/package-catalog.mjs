import {libraryProtocol,libraryRoute,libraryStatusRoute,contentItems} from './content-catalog.mjs'
// Fixed publisher inputs. The library also accepts a manifest ID, resolved
// only against allowlisted Humanoit objects. No client-supplied URLs or paths.
import {characterRoutes,requiredKeys} from './character-catalog.mjs'
import {anatomyArchive} from './anatomy-source.mjs'
import files from './pack-files.json' with {type:'json'}

const unreal='https://www.unrealengine.com/eula/unrealengine'
const epic={publisher:'Epic Games',terms:unreal,license:'Unreal Engine EULA · 5.9'}
export const groups={
  character:{...epic,title:'Character editor',use:'Body, head, rig, DNA and generated tables.'},
  skin:{...epic,title:'Skin detail',use:'Nine optional 2K normal and cavity maps in Skin.'},
  ...Object.fromEntries(contentItems.map(item=>[item.id,item])),
  athletic:{...epic,title:'Athletic shape',use:'Optional body source in BodySources.'},
  momentum:{title:'Momentum Human Rig',publisher:'Meta',license:'Apache 2.0',terms:'./body/NOTICE.txt',
    use:'Legacy body rig and studio shading. Repack the v1.2.2 rig locally.'},
  anatomy:{title:'Facial anatomy',publisher:'BodyParts3D',license:'CC BY 4.0',terms:'./licenses/BodyParts3D.txt',
    use:'Skull geometry for tissue simulation. Run the atlas converter locally.'},
  lowerLeg:{title:'Lower leg anatomy',publisher:'BodyParts3D',license:'CC BY 4.0',terms:'./licenses/BodyParts3D.txt',
    use:'Optional calf, shin and ankle atlas for the Calf inspector in Feet.'},
  textiles:{title:'After Hours textile detail',publisher:'Humanoit · private authoring',revision:'after-hours-textiles-v1',
    license:'Local use only · distribution pending review',terms:'https://ai.google.dev/gemini-api/terms',
    source:'Local material swatches generated with Google Nano Banana from user-supplied references',
    use:'Optional garment surface maps. Import only an authorized local copy and reopen the workspace.'},
  stockings:{title:'Stocking detail',publisher:'Sakura Rabbit',license:'Rights review pending',
    use:'Fold, weave and tear maps. Only use locally converted files from a source you have permission to use.'}
}
// Verify size and digest together, including supported earlier versions.
export function fileVersions(record){
  return [record,record.legacy,record.original,...(record.previous??[])].filter(Boolean)
}
export function expectedHash(record,size){
  return fileVersions(record).find(pin=>pin.bytes===size)?.sha256
}
export function matchesHash(record,size,hash){
  return Number.isSafeInteger(size)&&typeof hash==='string'&&
    fileVersions(record).some(pin=>pin.bytes===size&&pin.sha256===hash)
}
export const entries=Object.entries(files)
export const footsieKeys=entries.filter(([,record])=>record.group==='footsie2'||record.group==='footsie2-profile').map(([key])=>key)
export const textileKeys=entries.filter(([,record])=>record.group==='textiles').map(([key])=>key)
export const packageBase='/api/humanoit/packages'
export const fileRoute=key=>packageBase+'/file/'+key
export const modelRoute=id=>packageBase+'/model/'+id
export const models={
  face:{title:'Face landmarks',use:'Find facial features in a reference photo.',bytes:3758596,
    url:'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
    sha256:'64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'},
  pose:{title:'Body landmarks',use:'Match a pose and silhouette to a reference photo.',bytes:9398198,
    url:'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
    sha256:'5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1'}
}
for(const [id,file] of Object.entries(models))Object.freeze(Object.assign(file,{
  publisher:'Google MediaPipe',license:'Apache 2.0',terms:'./licenses/MediaPipe.txt',
  revision:'mediapipe-v1-'+file.sha256,path:id+'.task'
}))
Object.freeze(models)
export const conversions={
  lowerLeg:{...groups.lowerLeg,bytes:1606542,key:'Addons/anatomy/lower-leg.bin',path:'lower-leg.bin',
    url:anatomyArchive.url},
  anatomy:{...groups.anatomy,bytes:2797236,key:'Addons/anatomy/atlas.json',path:'atlas.json',
    url:anatomyArchive.url,
    use:'Download selected skull surfaces and simplify them locally for tissue simulation.'}
}
for(const [id,item] of Object.entries(conversions))Object.freeze(Object.assign(item,{
  revision:id+'-v1-'+files[item.key].sha256
}))
export const managed=Object.freeze({...models,...conversions})

export const packageRoutes=new Map([
  [packageBase,['GET']],
  [libraryRoute,['GET','POST']],[libraryStatusRoute,['GET']],
  ...characterRoutes,
  ...entries.map(([key])=>[fileRoute(key),['GET']]),
  ...Object.keys(managed).map(id=>[modelRoute(id),['GET','POST']])
])

// Older Companions reject unknown routes before CORS. Probing one would
// look like a network failure and disconnect the entire editor session.
export function supportsPackageRoute(path,service){
  if(path===modelRoute('lowerLeg')||path===fileRoute(conversions.lowerLeg.key))return service?.lowerLeg===true
  if(path===libraryRoute||path===libraryStatusRoute)return service?.library===libraryProtocol
  return packageRoutes.has(path)
}

export function inventory(present){
  const found=new Set(present)
  return Object.fromEntries(Object.keys(groups).map(id=>{
    const list=id==='character'?requiredKeys:groups[id].keys??entries.filter(([,record])=>record.group===id).map(([key])=>key)
    const missing=list.filter(key=>!found.has(key))
    return [id,{count:list.length,bytes:list.reduce((n,key)=>n+files[key].bytes,0),missing}]
  }))
}

// Only these add-ons can be requested by their legacy asset URLs.
export const addonPaths=new Map(entries.filter(([key])=>key.startsWith('Addons/')&&(!/\.(txt|json)$/.test(key)||key.startsWith('Addons/accessories/')||footsieKeys.includes(key)))
  .map(([key])=>[key.slice('Addons/'.length),key]))
export const atlasKey='Addons/anatomy/atlas.json'
export const contactKey='Addons/stockings/contact.txt'
