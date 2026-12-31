import {check} from './http.mjs'

// Humanoit defines the input and output of a task. This file lists the models
// that can do it and their limits. An adapter sends the request. The user
// pays the provider, and the provider owns the key and the switch.
//
// key: name in the local key store. enabled: switch in Settings. New providers
// are off until the user enables them.
export const providers={
  google:{name:'Google',title:'Nano Banana',keyName:'Gemini',settings:'gemini',key:'gemini',enabled:'geminiEnabled',on:true},
  tripo:{name:'Tripo',settings:'tripo',key:'tripo',enabled:'tripoEnabled',on:true},
  meshy:{name:'Meshy',settings:'meshy',key:'meshy',enabled:'meshyEnabled'},
  byteplus:{name:'BytePlus',settings:'ARK_API_KEY',key:'ARK_API_KEY',enabled:'byteplusEnabled'},
  fal:{name:'FAL',settings:'FAL_KEY',key:'FAL_KEY',enabled:'falEnabled'},
  replicate:{name:'Replicate',settings:'REPLICATE_API_TOKEN',key:'REPLICATE_API_TOKEN',enabled:'replicateEnabled'},
  alibaba:{name:'Alibaba',settings:'DASHSCOPE_API_KEY',key:'DASHSCOPE_API_KEY',enabled:'alibabaEnabled'}
}

const allRatios=['9:16','16:9','1:1','3:4','4:3','2:3','3:2']
// Models that take a size in pixels use the sizes in images.mjs.
const sheetRatios=['9:16','16:9','1:1']

// model: provider name for the model. textModel: name for a request without
// references. references: maximum number of input images.
export const imageModels=[
  {id:'nano-banana',name:'Nano Banana',provider:'google',model:'gemini-nano-banana-3',references:14,ratios:allRatios},
  {id:'byteplus-seedream-55',name:'Seedream 5.5',provider:'byteplus',model:'dola-seedream-5-5-261028',references:10,ratios:sheetRatios},
  {id:'byteplus-seedream-50-pro',name:'Seedream 5.0 Pro',provider:'byteplus',model:'dola-seedream-5-0-pro-260628',references:10,ratios:sheetRatios},
  {id:'byteplus-seedream-50-flash',name:'Seedream 5.0 Flash',provider:'byteplus',model:'dola-seedream-5-0-flash-260915',references:10,ratios:sheetRatios},
  {id:'byteplus-seedream-50-lite',name:'Seedream 5.0 Lite',provider:'byteplus',model:'seedream-5-0-260128',references:14,ratios:sheetRatios},
  {id:'byteplus-seedream-45',name:'Seedream 4.5',provider:'byteplus',model:'seedream-4-5-251128',references:14,ratios:sheetRatios},
  {id:'byteplus-seedream-40',name:'Seedream 4.0',provider:'byteplus',model:'seedream-4-0-250828',references:14,ratios:sheetRatios},
  {id:'fal-nano-banana-3',name:'Nano Banana 3',provider:'fal',model:'google/nano-banana-3/edit',textModel:'google/nano-banana-3',references:14,ratios:allRatios,shape:'ratio'},
  {id:'fal-seedream-55',name:'Seedream 5.5',provider:'fal',model:'bytedance/seedream/v5.5/edit',textModel:'bytedance/seedream/v5.5/text-to-image',references:10,ratios:sheetRatios},
  {id:'fal-qwen-image-3',name:'Qwen Image 3',provider:'fal',model:'alibaba/qwen-image-3/edit',textModel:'alibaba/qwen-image-3/text-to-image',references:3,ratios:sheetRatios,prompt:5000,verbatim:true},
  {id:'replicate-nano-banana-3',name:'Nano Banana 3',provider:'replicate',model:'google/nano-banana-3',references:14,ratios:allRatios},
  {id:'replicate-seedream-50-pro',name:'Seedream 5 Pro',provider:'replicate',model:'bytedance/seedream-5-pro',references:10,ratios:allRatios},
  {id:'replicate-qwen-image-3-pro',name:'Qwen Image 3 Pro',provider:'replicate',model:'alibaba/qwen-image-3-pro',references:1,ratios:allRatios},
  {id:'alibaba-qwen-image-30-pro',name:'Qwen Image 3.0 Pro',provider:'alibaba',model:'qwen-image-3.0-pro',references:3,ratios:sheetRatios},
  {id:'alibaba-qwen-image-21-pro',name:'Qwen Image 2.1 Pro',provider:'alibaba',model:'qwen-image-2.1-pro',references:10,ratios:sheetRatios}
]

// IDs are part of the saved task ID. Use only letters, digits and single
// hyphens, and never change the ID of a released model.
// views: maximum number of input images. tasks: Humanoit jobs that can use it.
export const meshModels=[
  {id:'tripo',name:'Tripo',provider:'tripo',views:4,tasks:['wizard']},
  {id:'meshy',name:'Meshy',provider:'meshy',views:1,tasks:['hair']},
  {id:'fal-tripo-h35',name:'Tripo H3.5',provider:'fal',model:'tripo3d/h3.5',views:4,tasks:['wizard','hair']},
  {id:'fal-meshy-75',name:'Meshy 7.5',provider:'fal',model:'meshy/v7.5',views:4,tasks:['wizard','hair']},
  {id:'fal-hunyuan-36',name:'Hunyuan3D 3.6',provider:'fal',model:'hunyuan-3d/v3.6',views:4,tasks:['wizard','hair']},
  {id:'byteplus-hyper3d-gen2',name:'Hyper3D Gen-2',provider:'byteplus',model:'hyper3d-gen2-260112',views:5,tasks:['wizard','hair']},
  {id:'replicate-rodin-gen2',name:'Hyper3D Rodin Gen-2',provider:'replicate',model:'hyper3d/rodin',views:5,tasks:['wizard','hair']},
  {id:'replicate-hunyuan-36',name:'Hunyuan3D 3.6',provider:'replicate',model:'tencent/hunyuan-3d-3.6',views:1,tasks:['hair']},
  {id:'alibaba-tripo-h31',name:'Tripo H3.1',provider:'alibaba',model:'Tripo/Tripo-H3.1',views:4,tasks:['wizard','hair'],china:true}
]

// The smallest limits that each task needs. A back sheet sends the master, the
// fitting template and the finished profile.
const imageTasks={
  wizard:{references:3,ratios:['9:16','16:9']},
  hair:{references:1,ratios:['1:1']},
  lips:{references:1,ratios:['16:9']}
}
const suits=(model,task)=>model.references>=imageTasks[task].references&&imageTasks[task].ratios.every(r=>model.ratios.includes(r))

// Read the key and switch at the time of use. The user can change them while
// the service runs.
export function access(env,id){
  const {name,title=name,keyName=name,key,enabled,on}=providers[id]
  const flag=env.integrations?.[enabled]
  const named={gemini:env.GEMINI_API_KEY,tripo:env.TRIPO_API_KEY,meshy:env.MESHY_API_KEY}
  return {name,title,keyName,enabled:on?flag!==false:flag===true,key:Object.hasOwn(named,key)?named[key]:env.keyFor?.(key)}
}
export const inChina=env=>env.integrations?.alibabaChina===true

export function authorize(env,model){
  const {title,keyName,enabled,key}=access(env,model.provider)
  check(enabled,'Enable '+title+' in Settings.')
  check(key,'Add your '+keyName+' key in Settings → '+title+'.')
  check(!model.china||inChina(env),'Alibaba runs this model only in China (Beijing). Select that region in Settings → Alibaba.')
  return key
}

function describe(env,model){
  const {name,enabled,key}=access(env,model.provider)
  return {id:model.id,shortName:model.name,provider:name,settings:providers[model.provider].settings,
    status:!key?'key':!enabled?'disabled':model.china&&!inChina(env)?'region':'ready'}
}
// Never return URLs or key values. The browser needs only names and status.
export const listImageModels=(env,task)=>imageModels.filter(m=>suits(m,task)).map(m=>describe(env,m))
export const listMeshModels=(env,task)=>meshModels.filter(m=>m.tasks.includes(task)).map(m=>describe(env,m))

export function imageModel(id,task){
  const model=imageModels.find(m=>m.id===id)
  check(model,'Unknown image model. Select a different model.')
  check(suits(model,task),model.name+' cannot do this task. Select a different image model.')
  return model
}
export function meshModel(id,task){
  const model=meshModels.find(m=>m.id===id)
  check(model,'Unknown 3D model provider. Select a different model.')
  check(model.tasks.includes(task),model.name+' cannot do this task. Select a different 3D model.')
  return model
}
