// One job: wears a garment on the character, then finds the skin which it hides
// and the halves of the built-in garment which it replaces. The page ends the
// Worker to cancel.
import {wearAsStored} from './clothing-wear.js'
import {outfitSkin} from './body-mask.js'

const memory='not enough memory. Close other projects and try again.'

export function createJob(post,{wear=wearAsStored,cover=outfitSkin}={}){
  return ({clothing,model,headVertices,poses,authorMask,template})=>{
    try{
      post({progress:'fit'})
      const {positions,skin}=wear(clothing,model)
      post({progress:'mask'})
      const covered=cover({garment:clothing.garment,fitted:{positions,skin},model,headVertices,poses,authorMask,template})
      post({result:{positions,skin,...covered}},[positions.buffer,skin.indices.buffer,skin.weights.buffer])
    }catch(e){
      post({error:e instanceof RangeError?memory:String(e?.message??e).slice(0,300)})
    }
  }
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  const run=createJob((message,transfer)=>self.postMessage(message,transfer))
  self.onmessage=({data})=>run(data)
}
