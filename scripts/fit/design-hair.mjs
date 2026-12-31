// node scripts/fit/design-hair.mjs study.json /private/study/trial-01
import {existsSync} from 'node:fs'
import {mkdir,readFile,realpath,stat,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {designHair,finishDesign} from '../../src/hair-studio/design/fit.js'
import {hairDraft} from './hair-draft.mjs'
import {authorArchive} from './author-hair.mjs'

const [input,dest,...extra]=process.argv.slice(2)
const draft=extra.length===1&&extra[0]==='--draft'
if(!dest||(extra.length&&!draft))throw Error('Usage: node scripts/fit/design-hair.mjs study.json NEW_PRIVATE_DIRECTORY [--draft]')
for(let d=await realpath(dirname(dest));d!==dirname(d);d=dirname(d))
  if(existsSync(join(d,'.git')))throw Error('Choose a private destination outside Git.')
if((await stat(input)).size>1e6)throw Error('Choose a design under 1 MB.')
const spec=JSON.parse(await readFile(input,'utf8'))
const start=performance.now()
const {recipe,...report}=designHair(spec)
const result=draft?'draft.svg':'style.hair'
const output=draft?hairDraft(recipe,spec):authorArchive(recipe,g=>finishDesign(g,spec))
report.draft=draft
report.buildMs=Math.round(performance.now()-start)
for(const warning of report.warnings)console.warn(warning)
if(report.curls.changed)console.log('Curled locks',report.curls.changed,'pitch limited',report.curls.limited)
report.groups=recipe.locks.map(l=>l.name)
report.note='Approximate lock envelopes before body contact. Missing rows cost 50 mm per edge. Verify the fitted result.'
await mkdir(dest,{mode:0o700})
const options={mode:0o600,flag:'wx'}
for(const [file,data] of Object.entries({'design.json':spec,'paths.locks.json':recipe,'report.json':report}))
  await writeFile(join(dest,file),JSON.stringify(data,null,2)+'\n',options)
await writeFile(join(dest,result),output,options)
console.log('Saved',result,'in',dest,report.buildMs,'ms')
console.log('Front / profile estimated edge error in mm',report.front.after.meanMm??'unmeasured',report.profile.after.meanMm??'unmeasured')
