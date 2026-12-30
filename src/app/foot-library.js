import {stateFor} from './runtime.js'
import {button} from './ui.js'
import {loadFootProfile,currentFootProfile,footsieStudy} from './footsie-profile.js'
import {starter} from '../content/starter.js'
import {applyFeet,captureFeet,sameFeet} from '../extremities/foot-presets.js'
import {deleteFeet,listFeet,renameFeet,saveFeet} from '../platform/foot-library.js'
import {communityFeet} from './community.js'
import {digitLibrary} from './digit-library.js'
import {footThumbnail} from './foot-thumbnail.js'

export function footLibrary(ctx){
  const library=digitLibrary(ctx,'foot',{
    items:[...starter.feet,...communityFeet],current:currentFootProfile,optional:loadFootProfile,capture:captureFeet,same:sameFeet,apply:applyFeet,thumbnail:footThumbnail,
    list:listFeet,save:saveFeet,rename:renameFeet,remove:deleteFeet
  })
  const open=()=>ctx.task('Opening Footsie 2…',async()=>{
    const state=await footsieStudy(stateFor('neutral','epic',ctx.library))
    return ctx.replace(state,{newProject:true,tab:'Feet',sub:'Shape'})
  }).then(changed=>{
    if(!changed)return
    ctx.origin.study='footsie'
    ctx.files.remember()
    return ctx.motion.start('Footsie',0,0)
  })
  library.append(button('Open Footsie 2 study',open,'FilePlus2','hand-study',
    'Open the fitted pair with study lighting in a separate project tab'))
  return library
}
