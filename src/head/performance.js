import {ageHead} from '../character/age.js'
import {allPresets} from './catalog.js'

export function fittedHead(s){
  // Workers receive an already fitted head without a project engine.
  const age=s.engine==='epic'&&s.detail?.age
  return age&&s.head?ageHead(s.head,age,allPresets[s.head.preset]?.values):s.head
}

// Face appearance is a project option. Keep it outside the signed neutral
// identity while passing the same settings to the editor, worker and baker.
export function performanceSettings(s){
  const head=fittedHead(s)
  return head&&s.look?.faceFidelity===true?{...head,faceFidelity:true}:head
}

const unit=x=>Number.isFinite(x)?Math.max(0,Math.min(1,x)):0
const sides=['L','R']
const actions=[
  ['smile','Smile','mouthCornerPull',['eyeCheekRaise',.24],['mouthDimple',.12]],
  ['cheekLift','Cheek lift','eyeCheekRaise'],
  ['dimple','Dimple','mouthDimple'],
  ['browLift','Brow lift','browRaiseIn','browRaiseOuter']
]
const control=(id,label)=>({id,label,group:'Facial performance',min:0,max:1,step:.01,default:0})
export const performanceControls=[control('seal','Lip seal'),...actions.flatMap(([id,label])=>
  sides.map(side=>control(id+side,label+(side==='L'?' left':' right'))))]

export function addPerformance(expr,set){
  if(!expr)return
  for(const [id,,...ops] of actions)for(const side of sides){
    const amount=unit(expr[id+side])
    if(!amount)continue
    for(const op of ops){
      if(typeof op==='string')set(op+side,amount)
      else set(op[0]+side,op[1]*amount)
    }
  }
}

// Decode the evaluated channels, so overrides, motion and the expression
// editor produce identical correctives. A lip seal is a local surface edit.
const mappings=new WeakMap()
export function facialActions(names,raw,seal=0){
  let ids=mappings.get(names)
  if(!ids){
    ids=new Map(names.map((name,i)=>[name,i]))
    mappings.set(names,ids)
  }
  const get=name=>unit(raw?.[ids.get(name)])
  const out={jawOpen:get('jawOpen'),seal:unit(seal),purse:0}
  for(const side of sides){
    out['smile'+side]=get('mouthCornerPull'+side)
    out['cheek'+side]=get('eyeCheekRaise'+side)
    out['squeeze'+side]=get('eyeSquintInner'+side)
    out['blink'+side]=get('eyeBlink'+side)
    out['brow'+side]=Math.max(get('browRaiseIn'+side),get('browRaiseOuter'+side))
    out.purse=Math.max(out.purse,get('mouthLipsPurseU'+side),get('mouthLipsPurseD'+side))
  }
  // A complete bilateral closure has a different meaning from a
  // one-sided lip curl. Keep it separate from the authored seal slider.
  out.together=Math.min(get('mouthLipsTogetherUL'),get('mouthLipsTogetherUR'),
    get('mouthLipsTogetherDL'),get('mouthLipsTogetherDR'))
  out.mouthActivity=out.seal
  for(const [name,i] of ids)if(name.startsWith('mouth')||name.startsWith('jaw'))out.mouthActivity=Math.max(out.mouthActivity,unit(raw?.[i]))
  return out
}

// Missing samples leave the input frame and its editable controls intact.
// In a short track, only the supplied prefix replaces authored channels.
export function faceSample(raw,base){
  if(!raw?.length||!base?.length)return null
  const n=Math.min(base.length,raw.length)
  for(let i=0;i<n;i++)if(!Number.isFinite(raw[i]))return null
  if(raw.length===base.length&&raw instanceof Float32Array)return raw
  const sample=base.slice()
  for(let i=0;i<n;i++)sample[i]=raw[i]
  return sample
}
