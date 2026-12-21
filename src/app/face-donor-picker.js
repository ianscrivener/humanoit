import {faceDonor} from '../head/face-donor.js'
import {facePackages,localFacePackages,installed} from '../content/character-library.js'
import {listFaces} from './storage.js'
import {resolveFace} from './face-library.js'
import {attr,button,div,h,info,span,titleRow} from './ui.js'

export function pickFaceDonor(ctx,apply){
  const state=ctx.s,region=ctx.marker
  const {main,close,dialog}=ctx.modal('Choose a source face')
  const status=info('Finding saved faces…')
  main.append(info('Copy the neutral shape while keeping your expression, skin, dental settings and head scale.'),status)
  const current=()=>dialog.open&&ctx.s===state&&ctx.tab==='Face'&&ctx.sub==='Blend'&&ctx.marker===region
  let choosing=false
  async function pick(row,item){
    if(!current()||choosing)return
    choosing=true
    try{
      if(item){
        status.textContent='Loading '+item.title+'…'
        row={...await resolveFace(item),id:item.id}
      }
      if(!current())return
      const donor=faceDonor(row)
      close()
      apply(donor)
    }catch(e){
      if(current())status.textContent=e.message
    }finally{choosing=false}
  }
  function collection(name,rows){
    if(!rows.length||!current())return
    const grid=div('saved-face-grid')
    for(const row of rows){
      const tile=attr(button('',()=>pick(row),'','saved-face-pick',row.name),{'aria-label':'Blend from '+row.name})
      tile.append(attr(h('img'),{alt:'',src:row.thumb,draggable:false}),span('',row.name))
      grid.append(tile)
    }
    main.append(titleRow(name),grid)
  }
  collection('This project',state.faceLibrary||[])
  async function load(){
    const packages=[...facePackages,...localFacePackages]
    const [library,available]=await Promise.all([
      listFaces().catch(()=>null),
      Promise.all(packages.map(item=>installed(item).catch(()=>false)))
    ])
    if(!current())return
    collection('My library',library||[])
    const choices=packages.filter((_,i)=>available[i])
    if(choices.length)main.append(titleRow('Face packages'),div('chip-grid',choices.map(item=>
      button(item.title,()=>pick(null,item),'','chip'))))
    if(choosing)return
    status.textContent=!library?'My library is unavailable.':!choices.length&&!library.length&&!state.faceLibrary?.length?
      'Save a face in Face → Shape → Save current, then return here.':''
  }
  void load()
}
