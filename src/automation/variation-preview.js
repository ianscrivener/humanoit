import {loadEpic} from '../epic/index.js'
import {prepareDefinition} from '../epic/definition.js'
import {calculate} from '../app/models.js'
import {setControls} from './controls-catalog.js'
import {captureBranch} from './review-capture.js'
import {CommandError} from './errors.js'

// A fit writes reusable pose buffers, the next measurement's initial guess
// and head caches. Even evaluating a cloned state on the editor's solver
// would change the active character. Give the preview its own runtime.
export async function variationPreview(ctx,s,batch,measure,signal,guard){
  if(ctx.file||s.layers.length||s.attachments?.face)
    throw new CommandError('Preview variations on a built-in body without imported identities or body blend layers.')
  const copy={s,body:ctx.body,model:ctx.model,bounds:ctx.bounds,edit:write=>write(s)}
  setControls(copy,batch)
  if(measure)s.solved=null
  const body=await loadEpic({native:true,signal,poseSkin:ctx.body.poseSkin})
  guard()
  const head=await body.enableHead({signal})
  guard()
  if(ctx.body.head.direct)await head.enableCreator()
  guard()
  if(!head.hasIdentity(s.head.preset))throw new CommandError('Choose a built-in face before varying this character.')
  if(s.detail?.muscleDefinition&&!body.definitionField&&ctx.runtime?.athletic)
    prepareDefinition(body,ctx.runtime.athletic)
  const model=calculate(body,s)
  if(!model.positions.every(Number.isFinite))throw new CommandError('Cannot preview this combination. Try narrower ranges.')
  s.look.animeFace=false
  return captureBranch({s,model,body,stage:ctx.stage},'variation',{signal,guard})
}
