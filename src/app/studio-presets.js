import {builtInBodies} from '../content/body-presets.js'
// Keep the saved ID stable. The launcher reads this without loading either rig.
export const names=Object.freeze(Object.fromEntries(builtInBodies.map(({id,name})=>[id,name])))
export const order=Object.freeze(Object.keys(names))
export const bodyPreset=id=>builtInBodies.find(p=>p.id===id)
export const presetsFor=engine=>engine==='epic'?order:[]
// Blend sources use the base solver without post-fit contours or posing.
// Keep derived cards in the gallery and Compare, out of this donor list.
export const donorsFor=engine=>presetsFor(engine).filter(id=>!bodyPreset(id).base)
export const defaultPresetFor=engine=>presetsFor(engine)[0]
export const engines={epic:'MetaHuman',momentum:'Momentum'}

export function knownEngine(doc){
  if(!Object.hasOwn(doc??{},'engine'))return 'epic'
  if(typeof doc.engine==='string'&&Object.hasOwn(engines,doc.engine))return doc.engine
}
export class UnsupportedEngine extends Error{
  constructor(engine){
    super(typeof engine==='string'&&engine.trim()?
      'This file needs the “'+engine+'” engine. Open it in a version of Humanoit that supports it.':
      'Invalid engine ID. Open this file in the editor that created it.')
    this.engine=engine
  }
}
export function savedEngine(doc){
  const id=knownEngine(doc)
  if(!id)throw new UnsupportedEngine(doc.engine)
  return id
}
