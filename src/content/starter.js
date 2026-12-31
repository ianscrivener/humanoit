// Versioned first-party recipes. These stable IDs are part of saved projects.
// The character meshes, solver tables and optional fabric maps are separate.
import {builtInFeet} from './foot-presets.js'
import {builtInHands} from './hand-presets.js'
import {nightPresets} from './night.js'
import {builtInBodies} from './body-presets.js'
export {petite} from './body-presets.js'

export const footsiePreset={
  id:'footsie2',name:'Footsie 2',packages:['footsie2','footsie2-profile'],
  description:'Fitted feet with pressure pads and spring response'
}

export const starter={
  id:'humanoit-starter',revision:8,title:'Humanoit Starter',publisher:'Humanoit',
  dependencies:['character'],
  bodies:builtInBodies,
  hands:builtInHands,
  feet:[...builtInFeet,footsiePreset],
  faces:[
    {id:'neutral',label:'Neutral',recommendedFill:'realistic'},
    {id:'anime',label:'Anime',base:'neutral',animeFace:true,recommendedFill:'anime'}
  ],
  garments:[
    {id:'sandTop',type:'sandTop',name:'Sand crop top'},
    {id:'sandShorts',type:'sandShorts',name:'Sand track shorts'},
    {id:'sweater',type:'sweater',name:'Foldover sweater'},
    {id:'pleats',type:'skirt',name:'Knife-pleated skirt'},
    {id:'tights',type:'stocking',name:'Sheer tights'},
    {id:'garter',type:'ribbon',name:'Satin garter'},
    // Drafted from the wearer. It takes the place of a fitted top.
    {id:'dressShirt',type:'custom',name:'Dress shirt',slot:'top',sewn:'laceTie'},
    ...nightPresets
  ]
}
