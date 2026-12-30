// Private offline conversion. Humanoit's evaluator fills only the first 263
// inputs and computes the 545 products. The external neck inputs stay zero.
// Keep the control indices stable for projects, workers and exported rigs.
import {readArray} from '../../src/character/arrays.js'
import {repack} from './procedural-mouth.mjs'

const rawCount=263,controlCount=808,inputCount=826

export function installExpressionTrim({head,assets}){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  if(!face.petiteFrame||!face.expressionRefit||face.expressionTrim)
    throw Error('Expected a refitted Petite profile without expression trimming')
  const source=assets.get('face.student')
  for(const key of ['psdRows','psdCols','psdValues','jointControlOffsets','jointChannels','jointValues']){
    const ref=face.parameters[key],input=readArray(source,ref),current=head[key]
    if(ref[1]<face.layerBytes||input.constructor!==current.constructor||
       input.length!==current.length||!input.every((v,i)=>v===current[i]))
      throw Error('Stale expression table')
  }
  const {psdRows,psdCols,psdValues,jointControlOffsets:offsets,jointChannels,jointValues}=head
  if(psdCols.length!==psdRows.length||psdValues.length!==psdRows.length||
     psdRows.some(i=>i<rawCount||i>=controlCount)||psdCols.some(i=>i>=inputCount||i>=rawCount&&i<controlCount)||
     offsets.length!==controlCount+1||offsets[0]||offsets.at(-1)!==jointChannels.length||
     jointChannels.length!==jointValues.length||offsets.some((v,i)=>i&&v<offsets[i-1]))
    throw Error('Invalid expression layout')

  // A single unavailable factor makes the entire product zero. Removing
  // only that factor would incorrectly activate the remaining inputs.
  const skip=new Set(psdRows.filter((_,i)=>psdCols[i]>=controlCount))
  if(!skip.size)throw Error('No inactive neck products')
  const keep=(_,i)=>!skip.has(psdRows[i])
  const jointControlOffsets=offsets.slice()
  let end=0
  for(let i=0;i<controlCount;i++){
    if(!skip.has(i))end+=offsets[i+1]-offsets[i]
    jointControlOffsets[i+1]=end
  }
  const changed={
    psdRows:psdRows.filter(keep),psdCols:psdCols.filter(keep),psdValues:psdValues.filter(keep),
    jointControlOffsets,jointChannels:jointChannels.slice(0,end),jointValues:jointValues.slice(0,end)
  }
  for(let i=0;i<controlCount;i++){
    if(skip.has(i))continue
    for(const key of ['jointChannels','jointValues'])
      changed[key].set(head[key].subarray(offsets[i],offsets[i+1]),jointControlOffsets[i])
  }
  const bytes=repack(face,source,source.subarray(0,face.layerBytes),changed)
  face.expressionTrim={version:1,source:'fitted-rig'}
  assets.set('face.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {removedProducts:skip.size,removedTerms:psdRows.length-changed.psdRows.length,
    removedResponses:jointValues.length-end,responses:end,bytesSaved:source.length-bytes.length}
}
