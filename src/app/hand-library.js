import {starter} from '../content/starter.js'
import {crossedHands} from '../content/crossed-hands.js'
import {applyHands,captureHands,sameHands} from '../extremities/hand-presets.js'
import {deleteHands,listHands,renameHands,saveHands} from '../platform/hand-library.js'
import {communityHands} from './community.js'
import {digitLibrary} from './digit-library.js'
import {handThumbnail} from './hand-thumbnail.js'
import {stateFor} from './runtime.js'
import {button} from './ui.js'

export function handLibrary(ctx){
  const library=digitLibrary(ctx,'hand',{
    items:[...starter.hands,...communityHands],capture:captureHands,same:sameHands,apply:applyHands,thumbnail:handThumbnail,
    list:listHands,save:saveHands,rename:renameHands,remove:deleteHands
  })
  // The web editor holds the character pack in one browser tab. Park the
  // current project with its undo stack and reuse the same live workspace.
  const open=()=>ctx.task('Opening crossed hands…',()=>{
    const state=crossedHands(stateFor('asian','epic',ctx.library))
    return ctx.replace(state,{newProject:true,tab:'Hands',sub:'Shape'})
  })
  library.append(button('Open crossed hands study',open,'FilePlus2','hand-study',
    'Open the paired pose and close-up lighting in a new project tab'))
  return library
}
