export const components=new Map([
  ['Runtime/epic/form-v1.bin','body.v8'],
  ['Runtime/head/model-v1.bin','face.v8'],
  ['Runtime/head/conform-v1.bin','fitting.v8'],
  ['Runtime/posing/skin-v1.bin','skinning.f32'],
  ['Tables/posing/solver-data.js','pose.f32']
])
export const browserProfile='/character/fitted/'
export const componentRoute='/api/humanoit/character-runtime/'
export const nativeTemplates=import.meta.env?.MODE==='petite'||import.meta.env?.MODE==='web'

// Keep file drops, the Conform menu and package status in sync. A current
// fitted surface generates its own sampling mask during the solve.
export function templateFittingRecord(body,native=nativeTemplates){
  if(!native)return 'layout-combined'
  return body?.scanProgram===1?null:'samples'
}

export const studentFiles={body:'body.student',face:'face.student',fitting:'face.student',skinning:'skinning.student',pose:'pose.student'}
