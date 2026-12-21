import {CommandError} from './errors.js'
import {Color} from 'three'
import {lashDefaults,lashTypes} from '../portrait/head-properties.js'

const styles=['default',...lashTypes]
const labels={UpperLength:'Upper length',LowerLength:'Lower length',FibreWidth:'Thickness',
  Curl:'Curl',Fan:'Outer sweep',Clumping:'Clumping',Melanin:'Melanin',Redness:'Redness',Roughness:'Roughness'}

export function lashControls(add,{head,look},changes=[],fidelity=look.faceFidelity===true){
  const get=()=>look.creatorLashes??lashDefaults
  function write(data){
    look.creatorLashes={...get(),...data}
    look.shade='studio'
  }
  const style=styles.indexOf(head.lashes??'default')
  const finalStyle=changes.find(c=>c.id==='lashes.style')?.value??style
  if(finalStyle===0&&changes.some(c=>c.id==='lashes.grooms'&&c.value===0))
    throw new CommandError('Natural lashes require grooms. Select a named lash style to disable grooms.')
  if(style>=0)add('lashes','Eyelashes',{id:'style',label:styles.map((s,i)=>i+' '+s).join(', '),min:0,max:styles.length-1},style,v=>{
    head.lashes=styles[v]
    write(v===0?{bEnableGrooms:true}:{})
  })
  add('lashes','Eyelashes',{id:'grooms',label:'Enable grooms on named lashes',min:0,max:1},
    +get().bEnableGrooms,v=>write({bEnableGrooms:!!v}),false)
  const fields=fidelity?{...labels,Lightness:'Lightness',SaltAndPepper:'White hairs'}:labels
  for(const [id,label] of Object.entries(fields)){
    add('lashes','Eyelashes',{id,label,min:0,max:1,step:.001},get()[id]??lashDefaults[id],v=>write({[id]:Math.fround(v)}),false)
  }
  const tint=new Color(...get().DyeColor).convertLinearToSRGB()
  for(const [index,id] of ['r','g','b'].entries()){
    add('lashes.DyeColor','Eyelashes',{id,label:'Dye color · '+id,min:0,max:255,unit:'sRGB'},Math.round(tint[id]*255),v=>{
      const dye=get().DyeColor.slice()
      dye[index]=new Color().setScalar(v/255).convertSRGBToLinear().r
      write({DyeColor:dye})
    },false)
  }
}
