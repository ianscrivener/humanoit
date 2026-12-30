// Local estimator only. The caller supplies the original and a single
// registered red annotation, so reruns cannot submit another provider job.
import {createHash} from 'node:crypto'
import {mkdir,realpath} from 'node:fs/promises'
import {basename,dirname,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {privatePath,save} from '../../normal-study/private.mjs'
import {png,readFaces} from '../beard/images.mjs'
import {browDensity} from './density.mjs'

const usage=`node scripts/fit/facial-hair/brows/index.mjs FRONT.png BROW_GUIDE.png
  --out NEW_PRIVATE_FOLDER [--face-package face.task]

Use a clear front portrait and a matching red-over-grayscale eyebrow
annotation. Preserve the face for registration and mark only existing
eyebrow hairs. A square center crop may be used for the annotation if the
face and both brows remain in view. This command never contacts a provider.
The outputs use the original front grid. Read density.png and confidence.png
together. Review guide.png against evidence.png and the original. For skin
sampling exclude pixels whose veto.png byte is greater than five.`
const digest=data=>createHash('sha256').update(data).digest('hex')
export async function measureBrows(args){
  const {values,positionals}=parseArgs({args,allowPositionals:true,options:{
    out:{type:'string'},'face-package':{type:'string'},help:{type:'boolean'}
  }})
  if(values.help)return null
  if(positionals.length!==2||!values.out)throw Error(usage)
  const requested=resolve(values.out)
  const folder=join(await privatePath(dirname(requested)),basename(requested))
  const [source,guide]=await readFaces(positionals,values['face-package'])
  const {density,confidence,guideLayer,evidence,veto,flow,report}=browDensity(source,guide)
  await mkdir(folder,{mode:0o700})
  report.files={}
  for(const [key,array] of Object.entries({density,confidence,guide:guideLayer,evidence,veto,flow})){
    const bytes=png(source.width,source.height,array)
    await save(join(folder,key+'.png'),bytes)
    report.files[key+'.png']={sha256:digest(bytes)}
  }
  await save(join(folder,'report.json'),JSON.stringify(report,null,2)+'\n')
  return report
}

if(process.argv[1]&&import.meta.url===pathToFileURL(await realpath(process.argv[1])).href){
  measureBrows(process.argv.slice(2)).then(report=>{
    if(!report)return console.log(usage)
    const {width,height,registration,sides}=report
    console.log(JSON.stringify({width,height,registration,sides}))
  }).catch(error=>{console.error(error.message);process.exitCode=2})
}
