// The job of the Worker. Synthetic only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createJob} from '../../src/metahuman/clothing-fit-worker.js'

const worn=()=>({positions:new Float32Array(9),
  skin:{joints:['root'],bindJoints:[0,0,0],influences:1,indices:new Uint16Array(3),weights:new Float32Array(3).fill(1)}})
const clothing={garment:{triangles:'t'},skeleton:[]}

function job(tools){
  const messages=[],transfers=[]
  createJob((message,transfer=[])=>{
    messages.push(structuredClone(message,{transfer}))
    transfers.push(transfer.length)
  },tools)({clothing,model:{name:'m'},headVertices:7,poses:['p'],authorMask:{width:1},template:{count:2}})
  return {messages,transfers}
}

test('the job wears the garment, then finds the skin it hides, and transfers the result',()=>{
  const asked=[]
  const {messages,transfers}=job({
    wear:(...args)=>{asked.push(args);return worn()},
    cover:(...args)=>{asked.push(args);return {mask:{empty:true},category:'top'}}
  })
  assert.deepEqual(messages.slice(0,2),[{progress:'fit'},{progress:'mask'}])
  assert.deepEqual(messages[2].result,{...worn(),mask:{empty:true},category:'top'})
  assert.equal(transfers[2],3)
  assert.deepEqual(asked[0],[clothing,{name:'m'}])
  const [input,...more]=asked[1]
  assert.equal(more.length,0)
  // The arrays of the garment as worn have been transferred by now.
  assert.deepEqual({...input,fitted:Object.keys(input.fitted)},{garment:clothing.garment,fitted:['positions','skin'],
    model:{name:'m'},headVertices:7,poses:['p'],authorMask:{width:1},template:{count:2}})
})

test('a failure of the job is one message',()=>{
  const throws=error=>()=>{throw error}
  assert.deepEqual(job({wear:throws(Error('no joint'))}).messages,[{progress:'fit'},{error:'no joint'}])
  assert.deepEqual(job({wear:worn,cover:throws(new RangeError('Array buffer allocation failed'))}).messages.at(-1),
    {error:'not enough memory. Close other projects and try again.'})
})
