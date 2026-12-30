// Offline extraction only. The original photo and the requested Nano Banana
// overlay already exist. No generation, upload, editor or project mutation.
import {createHash} from 'node:crypto'
import {existsSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {prepare} from '../../drawing.mjs'
import {save} from '../../normal-study/private.mjs'
import {fitBeard} from './density.mjs'
import {png,readFaces} from './images.mjs'
import {checkProfile} from './profile.mjs'

const usage=`node scripts/fit/facial-hair/beard/index.mjs --front APPROVED.png
  --overlay RED_ON_GRAY.png --out NEW_PRIVATE_DIR [--left PROFILE.png] [--face face.task]

Supply the original front view and its red-on-grayscale beard coverage pass.
The result is full-frame linear density.png, confidence.png and veto.png.
The optional nose-left profile supplies a held-out jaw texture check only.`

export async function run(args){
  const file={type:'string'}
  const {values:v}=parseArgs({args,options:{front:file,left:file,overlay:file,out:file,face:file,help:{type:'boolean'}}})
  if(v.help)return
  if(!v.front||!v.overlay||!v.out)throw Error(usage)
  if(existsSync(v.out))throw Error('Choose a new private output folder.')
  const [source,overlay,left]=await readFaces([v.front,v.overlay,...(v.left?[v.left]:[])],v.face)
  const fit=fitBeard(source,overlay),{report}=fit
  const profile=left?checkProfile(left,source,fit):null
  const dir=await prepare(v.out)
  const files={}
  async function write(name,image,bytes){
    const contents=png(image.width,image.height,bytes)
    files[name]={sha256:createHash('sha256').update(contents).digest('hex')}
    await save(join(dir,name),contents)
  }
  for(const key of ['density','confidence','veto'])await write(key+'.png',source,fit[key])
  if(profile){
    await write('left-support.png',left,profile.support)
    await write('left-confidence.png',left,profile.confidence)
    report.profile=profile.report
  }
  report.files=files
  await save(join(dir,'report.json'),JSON.stringify(report,null,2)+'\n')
  return report
}
if(process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  run(process.argv.slice(2)).then(r=>console.log(r?JSON.stringify({coverage:r.coverage,registration:r.registration}):usage))
    .catch(e=>{console.error(e.message);process.exitCode=2})
}
