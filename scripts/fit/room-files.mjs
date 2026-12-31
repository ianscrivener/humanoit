import {readFileSync,writeFileSync,realpathSync,existsSync} from 'node:fs'
import {resolve,join,dirname,basename,sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=realpathSync(fileURLToPath(new URL('../../',import.meta.url)))
export function external(path,output=false){
  const full=resolve(path)
  const target=output?join(realpathSync(dirname(full)),basename(full)):realpathSync(full)
  if(target===root||target.startsWith(root+sep))throw Error('Keep private files outside the checkout.')
  if(output&&existsSync(target))throw Error('Choose a new output path.')
  return target
}
export const write=(path,data)=>writeFileSync(path,data,{mode:0o600,flag:'wx'})
export const json=path=>JSON.parse(readFileSync(external(path),'utf8'))
