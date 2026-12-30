// Independent audit of a length-only trial, using the frozen maps rather
// than the site's already-scaled density or random activation threshold.
import {inflateSync} from 'node:zlib'
import {existsSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual,parseArgs} from 'node:util'
import {pathToFileURL} from 'node:url'
import {prepare} from '../../drawing.mjs'
import {read,save} from '../../normal-study/private.mjs'
import {readBundle,sha256} from '../../normal-study/project.mjs'
import {decodeLengths} from '../../../../src/portrait/strand-lengths.js'

const caps={beard:60,mustache:30,brow:24}
const usage=`node scripts/fit/facial-hair/beard/length-check.mjs BEFORE_DIR AFTER_DIR
  --beard BEARD_FIELD_DIR --brow BROW_FIELD_DIR --out NEW_PRIVATE_DIR
  [--layers beard,brow] [--gain 1.8] [--mode density|gain|constant]

Use paired original or paired Web runs with native --diagnostics enabled
on the length pass. Input folders and maps must remain outside Git.`

// Only accept the hash-checked lossless gray format emitted by images.mjs.
function gray(bytes,width,height){
  const n=bytes.readUInt32BE(33)
  if(bytes.readUInt32BE(0)!==0x89504e47||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height||
    bytes[24]!==8||bytes[25]!==0||bytes.toString('ascii',37,41)!=='IDAT'||bytes.length!==57+n)
    throw Error('Expected an original linear grayscale map.')
  const size=(width+1)*height
  const raw=inflateSync(bytes.subarray(41,41+n),{maxOutputLength:size})
  if(raw.length!==size)throw Error('Incomplete grayscale map.')
  const result=new Uint8Array(width*height)
  for(let y=0;y<height;y++){
    const row=y*(width+1)
    if(raw[row]!==0)throw Error('Expected unfiltered rows.')
    result.set(raw.subarray(row+1,row+1+width),y*width)
  }
  return result
}
async function readField(path,metadata){
  const {width,height,sourceSha256}=JSON.parse(await read(join(path,'report.json'),1e6))
  if(![width,height].every(v=>Number.isInteger(v)&&v>1)||width*height>16e6||sourceSha256!==metadata?.sourceSha256)
    throw Error('Mismatched field dimensions or original reference.')
  const out={width,height}
  for(const name of ['density','confidence']){
    const bytes=await read(join(path,name+'.png'),32e6)
    if(sha256(bytes)!==metadata[name+'Sha256'])throw Error('The original sampling field changed.')
    out[name]=gray(bytes,width,height)
  }
  return out
}
function sample(field,[x,y]){
  const {width:w,height:h}=field
  if(!(x>=0&&x<=w-1&&y>=0&&y<=h-1))return {confidence:0,amount:0}
  const u=Math.min(w-2,Math.floor(x)),v=Math.min(h-2,Math.floor(y)),i=v*w+u
  const dx=x-u,dy=y-v,weights=[(1-dx)*(1-dy),dx*(1-dy),(1-dx)*dy,dx*dy]
  let mass=0,sum=0
  for(const [k,index] of [i,i+1,i+w,i+w+1].entries()){
    const weight=weights[k]*field.confidence[index]
    mass+=weight;sum+=weight*field.density[index]
  }
  return {confidence:mass/255,amount:mass?sum/(255*mass):0}
}
const unit=x=>Number.isFinite(x)&&x>=0&&x<=1
export function verifyLengths(rows,field,{layer,gain=1.8,enabled=true,mode='density',packed}){
  if(!Object.hasOwn(caps,layer)||!(Number.isFinite(gain)&&gain>0&&gain<=2)||!rows.length||
     !['density','gain','constant'].includes(mode))throw Error('Invalid length audit.')
  const seen=new Set(),errors=[],bands=Array.from({length:5},()=>({count:0,previousMm:0,expectedMm:0,actualMm:0}))
  let packedErrors=0,packedSites=0
  let changed=0,unsupported=0,unsupportedChanged=0,bad=0,longer=0,shorter=0,worst=null
  for(const r of rows){
    if(!Number.isSafeInteger(r.id)||seen.has(r.id)||typeof r.active!=='boolean'||typeof r.previousActive!=='boolean')
      throw Error('Missing or duplicate strand identity.')
    seen.add(r.id)
    if(r.active!==r.previousActive)changed++
    if(!r.active||!r.previousActive)continue
    const {lengthMm:actual,previousLengthMm:before,observedConfidence:c}=r
    if(!(Number.isFinite(actual)&&Number.isFinite(before)&&actual>=0&&before>=0&&unit(c)&&unit(r.confidence))||
      (c>0&&!unit(r.sample))||c>r.confidence+.0002||(!r.frontVisible&&c>0))
      throw Error('Missing arc lengths or invalid evidence confidence.')
    const raster=r.frontVisible?sample(field,r.position):{amount:0,confidence:0}
    if(Math.abs(raster.confidence-r.confidence)>.00025||
      Math.abs((r.sample??0)-raster.amount)*raster.confidence>.00025)throw Error('Projected density or confidence differs from the field.')
    const requested=mode==='constant'?gain:mode==='gain'?1+(gain-1)*raster.amount:gain*raster.amount
    const factor=enabled?(1-c)+c*requested:1
    if(packed){
      const k=packed.get(r.id)
      if(k!==undefined)packedSites++
      if(!enabled||!c){
        if(k!==undefined)packedErrors++
      }else if(k===undefined&&Math.abs(factor-1)>.00025)packedErrors++
      // A brow shaft follows skin at each knot. Its neutral multiplier can
      // differ from the measured arc correction. Test its posed length below.
      else if(layer!=='brow'&&Math.abs((k??1)-factor)>.00025)packedErrors++
    }
    const expected=Math.min(caps[layer],before*factor),d=Math.abs(actual-expected)
    errors.push(d)
    if(!worst||d>worst.deltaMm)worst={id:r.id,before,actual,expected,amount:raster.amount,confidence:c,deltaMm:d}
    if(actual-before>.0005)longer++
    if(before-actual>.0005)shorter++
    if(!c||!enabled){
      unsupported++
      if(Math.abs(actual-before)>.0005)unsupportedChanged++
    }
    // Allow for packed multiplier precision, rounded source positions and
    // float vertex coordinates. Always report the full unsigned error.
    if(d>.005+.001*before)bad++
    if(!c)continue
    const bin=bands[Math.min(4,Math.floor(raster.amount*5))]
    bin.count++;bin.previousMm+=before;bin.expectedMm+=expected;bin.actualMm+=actual
  }
  for(const b of bands)if(b.count)for(const k of ['previousMm','expectedMm','actualMm'])b[k]/=b.count
  errors.sort((a,b)=>a-b)
  if(packed)packedErrors+=packed.size-packedSites
  return {pass:!changed&&!bad&&!unsupportedChanged&&!packedErrors,sites:seen.size,active:errors.length,changed,bad,unsupported,unsupportedChanged,
    packedSites,packedErrors,
    longer,shorter,p95Mm:errors[Math.floor(.95*errors.length)]??0,worst,bands}
}

export function verifyBundlePair(before,after,layers){
  const lengths=after.doc.look.faceGroomPhoto?.lengths
  if(!lengths||Object.keys(lengths).some(k=>!layers.includes(k))||before.doc.look.faceGroomPhoto?.lengths)
    throw Error('Unexpected layer or pre-existing length correction.')
  const {lengths:ignored,...photo}=after.doc.look.faceGroomPhoto
  const doc={...after.doc,look:{...after.doc.look,faceGroomPhoto:photo}}
  if(!isDeepStrictEqual(doc,before.doc)||!isDeepStrictEqual(after.assets,before.assets))
    throw Error('The length pass changed project content other than strand lengths.')
  const packed={}
  for(const layer of Object.keys(caps)){
    packed[layer]=Object.hasOwn(lengths,layer)?decodeLengths(layer,lengths[layer])?.scales:new Map()
    if(!packed[layer])throw Error('Invalid stored strand multipliers.')
  }
  return packed
}

async function snapshot(dir){
  const report=JSON.parse(await read(join(dir,'report.json'),1e6))
  const bytes=await read(join(dir,'candidate.humanoit'),256e6)
  if(sha256(bytes)!==report.candidateSha256)throw Error('Candidate changed after testing.')
  const {doc,files}=readBundle(bytes),assets={}
  for(const [name,data] of Object.entries(files))if(name!=='project.json')assets[name]=sha256(data)
  return {report,doc,assets}
}

export async function run(args){
  const text={type:'string'}
  const {values:v,positionals}=parseArgs({args,allowPositionals:true,options:{
    beard:text,brow:text,layers:text,gain:text,mode:text,out:text,help:{type:'boolean'}
  }})
  if(v.help)return
  const layers=(v.layers??'beard,brow').split(','),gain=Number(v.gain??1.8),mode=v.mode??'density'
  if(positionals.length!==2||!v.beard||!v.brow||!v.out||layers.some(k=>!Object.hasOwn(caps,k)))throw Error(usage)
  if(existsSync(v.out))throw Error('Choose a new private output folder.')
  const a=await snapshot(positionals[0]),b=await snapshot(positionals[1]),before=a.report,after=b.report
  const packed=verifyBundlePair(a,b,layers)
  if(before.candidateSha256!==after.sourceSha256||before.topology!==after.topology||before.web!==after.web||
    before.ids?.geometry!==after.ids?.geometry||before.ids?.front!==after.ids?.front||
    before.ids?.left!==after.ids?.left||!isDeepStrictEqual(before.alignment,after.alignment)||
    after.length?.mode!==mode||after.length?.factor!==gain||after.length?.mustache!==layers.includes('mustache'))
    throw Error('Choose a matching before and after pair.')
  const roots=JSON.parse(await read(join(positionals[1],'roots.json'),96e6))
  const result={gain,mode,layers,sourceSha256:after.sourceSha256,candidateSha256:after.candidateSha256,pass:true,reports:{}}
  for(const name of ['beard','brow']){
    const metadata=before.metadata?.[name]
    for(const key of ['densitySha256','confidenceSha256','sourceSha256'])
      if(!metadata?.[key]||metadata[key]!==after.metadata?.[name]?.[key])throw Error('The length pass changed a sampling map.')
    const field=await readField(v[name],metadata)
    for(const layer of name==='beard'?['beard','mustache']:['brow']){
      const r=verifyLengths(roots[layer],field,{layer,gain,mode,enabled:layers.includes(layer),packed:packed[layer]})
      if(r.sites!==before.summary[layer].stock||r.active!==before.reopened[layer].strands||
        r.active!==after.reopened[layer].strands||after.reopened[layer].changed)r.pass=false
      result.reports[layer]=r
      if(!r.pass)result.pass=false
    }
  }
  const dir=await prepare(v.out)
  await save(join(dir,'report.json'),JSON.stringify(result,null,2)+'\n')
  return result
}
if(process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  run(process.argv.slice(2)).then(r=>{
    if(!r)return console.log(usage)
    console.log(JSON.stringify(r))
    if(!r.pass)process.exitCode=1
  }).catch(e=>{console.error(e.message);process.exitCode=2})
}
