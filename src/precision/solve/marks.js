import {anchors,featureMarks} from './surface.js'

// The worker and offline preview share a 900 px orthographic image.
// A report from an older editor has no orientation or file digest.
export function readMarks(input,{turn,sha256}){
  const optional=featureMarks.filter(([id])=>input?.marks?.[id])
  if(!input?.marks||Array.isArray(input.marks)||Object.keys(input.marks).length!==anchors.length+optional.length)
    throw Error('Choose a face fit report with seven marks.')
  if(input.sha256!==undefined&&input.sha256!==sha256)
    throw Error('The saved marks do not match this mesh. Choose the original mesh and report.')
  if((input.turn??0)!==turn)throw Error('Turn the mesh to the saved orientation before loading marks.')
  const marks={}
  for(const [id,label] of [...anchors,...optional]){
    const xy=input.marks[id]
    if(!Array.isArray(xy)||xy.length!==2||xy.some(v=>!Number.isFinite(v)||v<0||v>=900))
      throw Error('Invalid mark · '+label)
    marks[id]=xy.slice()
  }
  return marks
}

// Marker drags are transient until pointer-up. Keep one complete edit per
// placement, repositioning or import, so Undo never deletes an unrelated mark.
export function markHistory(){
  let marks={}
  const previous=[]
  function replace(next){
    if(JSON.stringify(next)===JSON.stringify(marks))return
    const points=new Set(Object.values(next).map(xy=>xy.join(',')))
    if(points.size!==Object.keys(next).length)throw Error('Each landmark needs a distinct point.')
    previous.push(marks)
    if(previous.length>72)previous.shift()
    marks=next
  }
  return {
    get value(){return marks},
    get canUndo(){return !!previous.length},
    place(id,xy){replace({...marks,[id]:xy})},
    replace,
    undo(){if(previous.length)marks=previous.pop()}
  }
}
