import {readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {external,json,write} from './room-files.mjs'
import {parseArgs} from 'node:util'
import {packetFromProject} from './room-packet.mjs'
import {scene,render} from './room-render.mjs'

function numbers(value,n){
  const list=value.split(',').map(Number)
  if(list.length!==n||!list.every(Number.isFinite)||value.split(',').some(x=>!x.trim()))throw Error('Invalid camera values.')
  return list
}

const {positionals:[mode,input,out,...files],values}=parseArgs({
  options:{ids:{type:'string'},view:{type:'string'},angles:{type:'string'},
    size:{type:'string'},compare:{type:'boolean'}},allowPositionals:true
})
if(mode==='packet'&&out&&!files.length&&!Object.keys(values).length){
  const target=external(out,true)
  const packet=await packetFromProject(new Uint8Array(readFileSync(external(input))))
  write(target,JSON.stringify(packet))
  console.log(packet.id,packet.dimensions)
}else if(mode==='render'&&files.length){
  const target=external(out,true),packet=json(input)
  const pixels=Number(values.size??1280)
  if(!Number.isInteger(pixels)||pixels<128||pixels>1280)throw Error('Choose a size in whole pixels from 128 to 1280.')
  const compare=values.compare?(await import('./room-compare.mjs')).compareFits:undefined
  const {meshes,pieces,fitted}=scene(packet,files.map(json),values.ids?.split(','),compare)
  const {min,max,size}=packet.dimensions
  const center=min.map((v,i)=>(v+max[i])/2)
  const view=values.view===undefined?[...center,1.1*Math.max(size[1],Math.hypot(size[0],size[2]))]:numbers(values.view,4)
  if(view[3]<=0)throw Error('Use a positive view span.')
  const raw=values.angles??'0,45,90,135,180,270'
  const angles=numbers(raw,raw.split(',').length)
  if(new Set(angles).size!==angles.length||angles.some(x=>!Number.isInteger(x)||Math.abs(x)>360))
    throw Error('Choose distinct whole degrees between -360 and 360.')
  mkdirSync(target,{mode:0o700})
  for(const yaw of angles){
    write(join(target,yaw+'.png'),render(meshes,view,view[3],yaw,pixels))
    if(fitted)write(join(target,yaw+'-fitted.png'),render(fitted,view,view[3],yaw,pixels))
  }
  const report={body:packet.id,view,angles,pixels,pieces}
  write(join(target,'inspection.json'),JSON.stringify(report,null,2))
  console.log(report)
}else throw Error('See scripts/fit/room.md for packet and render usage.')
