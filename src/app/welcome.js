// Keep the initial screen independent of WebGL, character tables and the solver.
import './editor.css'
import {h,attr} from './ui.js'
import {launcher} from './nixie/project-dialogs.js'
import {thankForCoffee} from './nixie/coffee.js'

export function welcome(coffeeThanks=false){
  return new Promise(resolve=>{
    const safe=attr(h('input'),{type:'checkbox'})
    const graphicsOption=attr(h('label','pg-safe-graphics',safe,'Safe graphics'),{
      title:'Use a simple preview without textures or shadows if the viewport freezes.'
    })
    launcher({closed:true,graphicsOption,open:choice=>{
      resolve({...choice,safeGraphics:safe.checked})
      return true
    }})
    if(coffeeThanks)thankForCoffee()
  })
}
