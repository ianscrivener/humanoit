// Offline detail for a finished neutral fit. Reuse its frozen registration.
// No changes to the input project, scan, editor or wizard.
import {readFileSync,realpathSync,statSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {surfaceNormals} from '../../../src/character/surface-flow.js'
import {HEAD} from '../../../src/head/archive.js'
import {png} from '../../../src/hair-studio/locks/game-glb.js'
import {denseMask} from '../../../src/precision/solve/dense-mask.js'
import {checkDenseFrame} from '../../../src/precision/solve/dense-frame-check.js'
import {denseMaskOptions,readDenseOptions} from '../../../src/precision/solve/dense-options.js'
import {readDenseRegistration} from '../../../src/precision/solve/dense-registration.js'
import {headParts} from '../../../src/precision/solve/head-parts.js'
import {point,targetSurface} from '../../../src/precision/solve/surface.js'
import {classifyScan} from '../../../src/precision/solve/wrap-target.js'
import {faceTile} from '../../fit/normal-study/uv.mjs'
import {denseInputs} from '../fit-dense.mjs'
import {digest,loadWearer,neutral,privateProject} from '../dense-project.mjs'
import {bakeNormals} from './atlas.mjs'
import {measureRelief} from './relief.mjs'

const usage=`node scripts/precision/normal-detail/bake.mjs PROJECT.humanoit SCAN.glb
  --registration FROZEN.json --out NEW_PRIVATE_FOLDER
  [--size 2048] [--strength 1] [--reach 2.25] [--options MASK.json] [--turn 270]

Use a frozen frame from the same scan and wearer. Size is 512, 1024,
2048 or 4096. Strength is 0–1 and ray reach is >0 to 6 mm per side.
The optional dense mask recipe controls eligible skin and feathering.
Only the mask is reused. Select normal strength and reach here.
Output normal.png is an opaque, linear Face 1001 tangent normal (+Y up).
Keep the chart and hashes in report.json with the file for import.
To prepare a private copy, run
  node scripts/fit/normal-study/attach.mjs PROJECT.humanoit BAKE_DIR --out NEW_PRIVATE_FOLDER`

// The split UV indices have already been checked against data.triangles.
// Include visible skin only. The mask supplies the anatomical feather.
function faceRegions(data,rig){
  const t=data.triangles,labels=new Array(t.length/3).fill(null)
  const {outer,regions,hidden}=headParts(data,rig)
  let j=0
  for(let i=0;i<t.length&&j<outer.length;i+=3){
    if(t[i]!==outer[j]||t[i+1]!==outer[j+1]||t[i+2]!==outer[j+2])continue
    if(!hidden[j/3])labels[i/3]=regions[j/3]
    j+=3
  }
  if(j!==outer.length)throw Error('Face tile and skin topology differ.')
  return labels
}

export async function bakeDetail(args,say=()=>{}){
  const text={type:'string'}
  const {positionals,values}=parseArgs({args,allowPositionals:true,options:{
    registration:text,out:text,options:text,turn:text,size:text,strength:text,reach:text,help:{type:'boolean'}
  }})
  if(values.help){say(usage);return}
  const {registration,out}=values
  if(!registration||!out||positionals.length!==2)throw Error(usage)
  const size=Number(values.size??2048),strength=Number(values.strength??1),reach=Number(values.reach??2.25)
  if(![512,1024,2048,4096].includes(size)||!(strength>=0&&strength<=1)||!(reach>0&&reach<=6))throw Error(usage)
  const flags=[...positionals,'--registration',registration,'--out',out]
  if(values.turn!==undefined)flags.push('--turn',values.turn)
  if(values.options)flags.push('--options',values.options)
  const spec=denseInputs(flags)
  const options=readDenseOptions(spec.options)
  if(statSync(spec.source).size>256e6)throw Error('Choose an unrigged project of at most 256 MB.')
  const project=readFileSync(spec.source)
  say('Loading the fitted wearer and native UV layout…')
  const {data,rig,pose,doc,offset,wearerReplayMm}=await loadWearer(privateProject(project))
  const head=neutral(doc.head)
  const frame=spec.frame,alignment=readDenseRegistration(frame.registration,{...frame,offset})
  const base=pose(head),tile=faceTile(data),normals=surfaceNormals(data)(base)
  const positions=new Float32Array(3*HEAD)
  for(let i=0;i<HEAD;i++)point(base,i).toArray(positions,3*i)
  const mask=denseMask({data,rig,head,positions:base,...denseMaskOptions(rig,head,options)})
  if(!mask.some(Boolean))throw Error('No active skin in the dense mask.')
  const regions=faceRegions(data,rig)
  say('Indexing the scan in the frozen wearer frame…')
  const bvh=targetSurface(spec.geometry,alignment,true)
  const frameCheck=checkDenseFrame(positions,headParts(data,rig),bvh)
  if(frameCheck.status!=='pass')
    throw Error('Scan alignment '+frameCheck.status+'. Recheck the registered scan against this wearer before baking normals.')
  say('Classifying the registered scan…')
  const scan=classifyScan(bvh)
  const {pixels,report}=bakeNormals({positions,normals,mask,tile,regions,bvh,scan,size,strength,reach,onStep:say})
  if(!report.matched||report.coverage<.2)
    throw Error('Too little reliable surface for normal transfer. Check the saved frame and mask.')
  const bytes=png(size,pixels)
  const relief=measureRelief({bvh,data,rig,positions,mask,scan,onStep:say})
  const result={...report,frameCheck,relief,chart:tile.chart,projectSha256:digest(project),scanSha256:frame.sha256,
    normalSha256:digest(bytes),turn:frame.turn,registration:alignment,wearerReplayMm,
    maskSha256:digest(mask),format:'Face 1001, OpenGL +Y, linear RGBA8, opaque, top row v=1'}
  const write=spec.create()
  write('normal.png',bytes)
  write('report.json',JSON.stringify(result,null,2)+'\n')
  return result
}

if(process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  bakeDetail(process.argv.slice(2),message=>console.error(message)).then(result=>{
    if(!result)return
    const {size,chart,matched,coverage,meanBeforeDeg,meanAfterDeg,meanEncodedDeg,normalSha256}=result
    console.log(JSON.stringify({size,chart,matched,coverage,meanBeforeDeg,meanAfterDeg,meanEncodedDeg,normalSha256}))
  }).catch(error=>{console.error(error.message);process.exitCode=2})
}
