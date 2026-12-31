// node scripts/fit/author-hair.mjs original.locks.json new.hair
import {existsSync} from 'node:fs'
import {readFile,realpath,stat,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {strToU8,zipSync} from 'fflate'
import {authorHair} from '../../src/hair-studio/author.js'
import {readStyle} from '../../src/hair-studio/bake.js'
import {N} from '../../src/hair-studio/curves.js'
import {encodeAsset} from '../../src/hair-studio/import.js'
import {includeHairNotice} from '../../src/hair-studio/export-terms.js'

export function authorArchive(recipe,finish){
  const {data,groom,color}=authorHair(recipe)
  finish?.(groom)
  const style={version:1,groom,color,samples:N,space:'Humanoit portrait-local meters, Y up'}
  const files={'style.json':strToU8(JSON.stringify(style)),'wig.bin':new Uint8Array(encodeAsset(data))}
  includeHairNotice(files,groom,data)
  const bytes=zipSync(files,{level:1,mtime:new Date(2000,0,1)})
  readStyle(bytes)
  return bytes
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [source,dest,...extra]=process.argv.slice(2)
  if(!dest?.endsWith('.hair')||extra.length)throw Error('Usage: node scripts/fit/author-hair.mjs original.locks.json new.hair')
  for(let d=await realpath(dirname(dest));d!==dirname(d);d=dirname(d))
    if(existsSync(join(d,'.git')))throw Error('Choose a private destination outside Git.')
  if((await stat(source)).size>1e6)throw Error('Choose a lock recipe under 1 MB.')
  const bytes=authorArchive(JSON.parse(await readFile(source,'utf8')))
  await writeFile(dest,bytes,{flag:'wx',mode:0o600})
  console.log('Saved authored editable strands to',dest)
}
