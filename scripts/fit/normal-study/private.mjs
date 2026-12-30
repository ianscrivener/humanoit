import {existsSync} from 'node:fs'
import {readFile,realpath,stat,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'

export async function privatePath(path){
  const actual=await realpath(path)
  for(let d=actual;d!==dirname(d);d=dirname(d))
    if(existsSync(join(d,'.git')))throw Error('Keep projects, textures and reports outside Git.')
  return actual
}
export async function read(file,limit){
  const path=await privatePath(file),info=await stat(path)
  if(!info.isFile()||!info.size||info.size>limit)throw Error('Invalid private study input size.')
  return readFile(path)
}
export const save=(name,data)=>writeFile(name,data,{mode:0o600,flag:'wx'})
