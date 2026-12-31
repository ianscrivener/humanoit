// Check exactly what the source snapshot, static builds and Companion ZIPs
// can expose. This guards known bytes and paths. It cannot establish rights.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {constants,copyFileSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync} from 'node:fs'
import {dirname,join,relative,resolve} from 'node:path'
import {unzipSync} from 'fflate'
import {entries,fileVersions,managed} from '../services/package-catalog.mjs'
import {libraryItems} from '../services/content-catalog.mjs'
import {hairAssets} from '../services/safe-hair-assets.mjs'
import {companionDownloads} from '../services/web-downloads.mjs'

const sha=(bytes,algorithm='sha256')=>createHash(algorithm).update(bytes).digest('hex')
const unsafe=new Set(),sourceHashes=new Map()
const targets=[...entries.flatMap(([,f])=>fileVersions(f)),...Object.values(managed),...hairAssets,
  ...libraryItems.flatMap(item=>item.preview?[item.preview]:[])]
// Include publisher inputs, compiled derivatives, old encodings and private
// generated C++ inputs. Very short stubs such as a lone newline carry no
// useful identity. GitDependencies stores SHA-1 of the raw payload, whereas
// a source repository Git ID includes an object header.
for(const file of ['services/character-pins.json','services/character/provenance.json']){
  if(!existsSync(file))continue
  const record=JSON.parse(regular(file))
  for(const item of Object.values(record.inputs??{})){
    if(/(?:^|\/)(?:license|notice)(?:\.|$)/i.test(item.path))continue
    targets.push(item)
  }
}
const hashes=new Set(targets.filter(t=>t.sha256&&(t.bytes===undefined||t.bytes>=64)).map(t=>t.sha256))
// Block known Oodle 2.9.10 binaries even when renamed. No decoder is bundled.
for(const digest of [
  'b09af35f6b84a61e2b6488495c7927e1cef789b969128fa1c845e51a475ec501',
  '6f5d41a7892ea6b2db420f2458dad2f84a63901c9a93ce9497337b16c195f457',
  'ed7e98f70be1254a80644efd3ae442ff61f854a2fe9debb0b978b95289884e9c'
])hashes.add(digest)
// Reject renamed historical binaries, private inputs and adapter sources too.
const retired='services/character/retired-hashes.json'
if(existsSync(retired)){
  for(const digest of JSON.parse(regular(retired))){
    if(!/^[a-f0-9]{64}$/.test(digest))throw Error('Invalid retired file fingerprint.')
    hashes.add(digest)
  }
}
const dependencies=new Map()
for(const item of targets){
  const digest=item.kind==='gitdeps'?item.sha1:item.blob
  if(!digest||!item.bytes||item.bytes<64)continue
  if(!dependencies.has(item.bytes))dependencies.set(item.bytes,new Set())
  dependencies.get(item.bytes).add(digest)
}
const publicFiles=new Set(regular('services/web-assets.txt').toString().trim().split(/\r?\n/))
const stale=new Set(entries.flatMap(([key])=>{
  if(key.startsWith('Runtime/'))return ['public/'+key.slice(8)]
  if(key.startsWith('Tables/')&&key.endsWith('.json'))return ['src/'+key.slice(7)]
  return []
}))
const privatePaths=[
  /(^|\/)(?:\.git|\.auth|PrivateAssets|Addons|Runtime\/(?:dna|head|epic|motion|posing|studio)|Tables)(\/|$)/i,
  /^(?:projects|backups?|private|references|research|studies|exports|renders)\//i,
  /(^|\/)(?:\.env(?:\..*)?|\.envrc|\.npmrc|\.netrc|api-keys\.json|credentials\.json|service-account[^/]*\.json|storageState\.json|Commit\.gitdeps\.xml)$/i,
  /\.(?:pem|key|p12|pfx|task|safetensors|ckpt|pt|pth|onnx|uasset|uexp|ubulk|mhpkg|npz|npy|obj|fmr|fmo|r8|dna|body|humanoit|forma|ultrahuman|skin|ao|hair|data|pca|mesh|binary|glb|gltf|fbx|blend|rar|tar|gz|tgz|7z|zip)$/i,
  // Third-party Oodle libraries must stay out of all builds.
  /(^|\/)[^/]*oo2(?:core|ext|net)[^/]*\.(?:dll|dylib|so|a|lib)(?:\.\d+)*$/i,
  /stocking-(?:tears(?:-low)?|weave|folds)(?:-[\w-]+)?\.(?:bin|png|js)$|head\/tissue\/atlas\/mesh\.js$/i
]
const forbidden=name=>privatePaths.some(pattern=>pattern.test(name))||stale.has(name)

// The source distribution intentionally includes two AnyHair executables
// and a procedurally synthesized micro-normal. Review changes to these bytes.
const resources=new Map([
  ['studio/micro-normal.bin','04368ec5ba46b942700e881e1890217f67e2bffd93efda89192f70ba9e0bb7f8'],
  ['hair-solver/mesh_to_groom.wasm','f2088cf031cb4b5fc591e5951538f0e0e28db8048af9900131eb8814924f307f'],
  ['hair-solver/mesh_to_groom_64.wasm','439fe9ae6c5dbc0ed79cfdb0120156bb35d74031c79051aaca0fa14a6631345e']
])
// Only these reviewed images belong in the source docs. They are never
// public/ assets or Companion inputs. A replacement needs a fresh review.
const guideImages=new Map([
  ['docs/images/banner.webp','5ebf2fe11dfbc38372884e2fa7ae3d3f6a9d2d4ced8aafbc8df8288c44c06dc4'],
  ['docs/images/clay.webp','ae28888990e70dba42c6f0f5ce4de3a17c478f91d4b3b5b55daf00c6db5327fc'],
  ['docs/images/clothing.webp','c102c311b4794317a716e245e7428008eda9f215897282dc7ba73825435038b9'],
  ['docs/images/companion.webp','c52fced9e60a77b98cbb7a63ac035adeee8a1e23831387bf115f493c1aa31dc1'],
  ['docs/images/editor.webp','2e10df998ae2ed3523d0430596070f510740b8bf4cf36c99c832962dda1a1cb1'],
  ['docs/images/eye-motion.webp','540532826f0e869e65d7d4bd9b4311f7e64f52ac965bed011f1812694a00df86'],
  ['docs/images/face.webp','ef750ca68de3a2f84dec495d2fc5157472c5e0636bc6f5c821c516fb80f0336f'],
  ['docs/images/hair.webp','02871930c0173e57ce67e8862b5fdd90dd2381673726c8c0e49f878d5f5fe19f'],
  ['docs/images/hand.webp','d31bfa9143313de78961956f0809f581b206cb19d449fb4ecd8e2d2487171e24'],
  ['docs/images/iris.webp','610e29e9b0c301a0653a9c32d4c0b79c2d6ec7d2301d0ae995901e55787b0939'],
  ['docs/images/pattern.webp','b764ef18fe816e86e802b1d94d1e6e13c2dd1563c4853352687f71d0d0046ef8'],
  ['docs/images/ribbon.webp','f1550ef53553f34b5353fec008f6faae833d766883ab7ea1c1f564994f2c6e60'],
  ['docs/images/stance.webp','c864916b72239469ea5059149be077cdad26dfb23c13532291300fdc44246465'],
  ['docs/images/studio.webp','8a3c0831b33d7264b46a799c4e2c6fe0b7316c3e0c3ad6b3f57e09f0b8127fd2'],
  ['docs/images/tiptoe.webp','a94a809930178f92d728de31d2cad3543c2d19c8e2bacce21a97fb2fd7b6f8aa'],
  ['docs/images/wire.webp','d1fcea6e24a7706b8e4510e51ea45826b1802e3317c48ccaa09d766ab2d1d46c']
])
// The locked meshoptimizer JavaScript embeds WASM in chunks. Match those
// exact fragments instead of exempting every bundle that contains one.
const fragments=text=>text.match(/[A-Za-z0-9+/_-]{96,}/g)??[]
const meshopt=new Set(['clusterizer','decoder','encoder','simplifier'].flatMap(part=>
  fragments(readFileSync(new URL('../node_modules/meshoptimizer/meshopt_'+part+'.js',import.meta.url),'utf8'))
))
function inspect(name,bytes,asset){
  const hash=sha(bytes)
  if(hashes.has(hash)||dependencies.get(bytes.length)?.has(sha(bytes,'sha1')))
    unsafe.add('Private package content · '+name)
  if(guideImages.get(name)===hash)return hash
  if(asset&&publicFiles.has(asset)){
    const expected=sourceHashes.get('public/'+asset)??resources.get(asset)
    if(expected&&expected!==hash)unsafe.add('Changed public asset · '+name)
    if(resources.has(asset)||/\.(?:png|webp|jpg)$/i.test(asset))return hash
  }
  if(/^(?:dist|output\/web)\/assets\/vision_wasm_internal-[\w-]+\.wasm$/.test(name)){
    if(hash!==sha(readFileSync('node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm')))
      unsafe.add('Unrecognized vision runtime · '+name)
    return hash
  }
  if(/^(?:dist|output\/web)\/assets\/[^/]+\.woff2?$/.test(name)&&/^wO(?:FF|F2)$/.test(bytes.toString('ascii',0,4)))return hash
  if(bytes.includes(0)||/\.(?:bin|wasm|exe|dylib|dll|png|webp|jpe?g|tiff?|psd|dng|mp4|mov|wav|mp3)$/i.test(name))
    unsafe.add('Unreviewed binary · '+name)
  else{
    const text=bytes.toString()
    const encoded=fragments(text).filter(chunk=>!meshopt.has(chunk))
    if(encoded.some(chunk=>chunk.length>=2048)||encoded.reduce((total,part)=>total+part.length,0)>8192)
      unsafe.add('Review embedded binary · '+name)
    if(/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/.test(text))unsafe.add('Private key · '+name)
  }
  return hash
}

const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:64*1024*1024}).split('\0').filter(Boolean)
function walk(dir){
  return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    if(dir==='.'&&['.git','dist','node_modules','output'].includes(entry.name))return []
    const path=dir==='.'?entry.name:dir+'/'+entry.name
    return entry.isDirectory()?walk(path):[path]
  })
}
function regular(path){
  const file=lstatSync(path)
  if(!file.isFile()||realpathSync(path)!==resolve(path))throw Error('Unexpected link or special file · '+path)
  if(file.size>16*1024*1024)throw Error('Review oversized asset · '+path)
  return readFileSync(path)
}
const checkout=existsSync('.git')
const source=checkout?git('ls-files','-co','--exclude-standard','-z').filter(p=>lstatSync(p,{throwIfNoEntry:false})):walk('.')
// A tracked file can reappear despite a private path in the repository's
// ignore rules. Keep the release check independent of personal Git settings.
const trackedIgnored=checkout?new Set(git('ls-files','-ci','--exclude-per-directory=.gitignore','-z')):new Set()
for(const path of source){
  const asset=path.startsWith('public/')?path.slice(7):undefined
  if(forbidden(path)||trackedIgnored.has(path)||asset&&!publicFiles.has(asset))unsafe.add(path)
  sourceHashes.set(path,inspect(path,regular(path),asset))
}
for(const asset of publicFiles)if(!sourceHashes.has('public/'+asset))unsafe.add('Missing public source · '+asset)
console.log('Working tree · '+source.length+' candidate files')

// Inspect compressed members in memory. Reject duplicates, traversals,
// nested archives and unbounded output. Only skip the native launcher,
// app icon and Node executable at their exact locations.
const archives=new Set()
function checkZip(path,bytes){
  const digest=sha(bytes)
  if(archives.has(digest))return
  const app='Humanoit Companion.app/Contents/'
  const mac=path.endsWith('macos-arm64.zip')||path.endsWith('macos-x64.zip')
  const root=mac?app+'Resources/runtime/':'Humanoit Companion/'
  const native=new Set(path.includes('companion-cli-')?[]:mac?[root+'bin/node',app+'MacOS/HumanoitCompanion',app+'Resources/Humanoit.icns']:[root+'bin/node.exe'])
  const names=new Set()
  let total=0
  const contents=unzipSync(bytes,{filter:entry=>{
    const key=entry.name,lower=key.toLowerCase()
    total+=entry.originalSize
    if(names.size>=2000||total>256*1024*1024)throw Error('Unexpected Companion size · '+path)
    if(names.has(lower)||/(^|\/)\.{1,2}(\/|$)|^\/|\/\/|[\\:\0]/.test(key)||forbidden(key))
      unsafe.add(path+'/'+key)
    names.add(lower)
    if(native.has(key)||key.endsWith('/'))return false
    if(entry.originalSize>16*1024*1024)throw Error('Oversized Companion resource · '+key)
    return true
  }})
  for(const [key,data] of Object.entries(contents)){
    const asset=key.startsWith(root+'public/')?key.slice(root.length+7):undefined
    if(asset&&!publicFiles.has(asset))unsafe.add(path+'/'+key)
    inspect(path+'/'+key,Buffer.from(data),asset)
  }
  archives.add(digest)
}

const builtFile=/^(?:(?:index|editor|face)\.html|pack-worker\.js|assets\/[^/]+\.(?:js|css|woff2?|wasm))$/
// An isolated Railway release is checked before its ZIP leaves this machine.
const release=process.argv[2]==='--release-web'?process.argv[3]??'':null
if(release!=null&&!/^output\/\.railway-[a-zA-Z0-9]{6}\/output\/web$/.test(release))throw Error('Unexpected Railway build directory.')
const builds=release?[release]:process.argv.includes('--source-only')?[]:['dist','output/web','output/companion']
for(const root of builds){
  if(!existsSync(root)&&!release)continue
  if(realpathSync(root)!==resolve(root))throw Error('Unexpected build link · '+root)
  const list=walk(root)
  const downloads=root==='output/companion'?root:root+'/companion'
  const verified=new Set()
  if(downloads&&existsSync(downloads)){
    if(realpathSync(downloads)!==resolve(downloads))throw Error('Unexpected download link · '+downloads)
    const manifest=downloads+'/manifest.json'
    if(existsSync(manifest))regular(manifest)
    await companionDownloads(({fileName,source})=>{
      if(!fileName.endsWith('.zip'))return
      const path=downloads+'/'+fileName.slice('companion/'.length)
      checkZip(path,source)
      verified.add(path)
    },resolve(downloads))
  }
  for(const path of list){
    if(verified.has(path))continue
    const asset=path.slice(root.length+1)
    if(forbidden(path))unsafe.add(path)
    if(downloads&&path.startsWith(downloads+'/')){
      if(path!==downloads+'/manifest.json')unsafe.add('Unlisted Companion file · '+path)
    }else if(!publicFiles.has(asset)&&!builtFile.test(asset))unsafe.add('Unlisted build file · '+path)
    if(!path.endsWith('.zip'))inspect(release?'output/web/'+asset:path,regular(path),asset)
  }
  console.log(root+' · '+list.length+' files')
}
// Direct tree references (for example, editor checkpoints) have no commit
// and so are invisible to git log. Keep those warnings separate from what
// someone would share by publishing the branch.
const historical=checkout?new Set(git('log','--all','--no-renames','--format=','--name-only','-z').filter(forbidden)):new Set()
const checkpointPaths=new Set()
if(checkout){
  const refs=git('for-each-ref','--format=%(objecttype) %(objectname)').join('').split('\n')
  const trees=new Set(refs.filter(row=>row.startsWith('tree ')).map(row=>row.slice(5)))
  for(const tree of trees){
    for(const path of git('ls-tree','-rz','--name-only',tree))
      if(forbidden(path)&&!historical.has(path))checkpointPaths.add(path)
  }
}
if(checkpointPaths.size){
  console.warn('Local Git tree references contain '+checkpointPaths.size+' additional private paths. Exclude Git metadata from the source copy.')
  if(process.argv.includes('--history'))for(const path of checkpointPaths)unsafe.add('Local tree · '+path)
}
if(historical.size){
  console.warn('Existing history contains '+historical.size+' private asset paths. Do not publish this history.')
  if(process.argv.includes('--history'))for(const path of historical)unsafe.add('History · '+path)
}
if(unsafe.size){
  console.error([...unsafe].join('\n'))
  throw Error('Package audit failed.')
}
console.log('No catalogued private assets found. Source provenance and export terms still need review.')
if(process.argv[2]==='snapshot'){
  mkdirSync('output',{recursive:true})
  if(realpathSync('output')!==resolve('output'))throw Error('Unexpected output link.')
  const target=mkdtempSync(resolve('output','source-'))
  try{
    for(const path of source){
      const dest=join(target,path)
      mkdirSync(dirname(dest),{recursive:true})
      copyFileSync(path,dest,constants.COPYFILE_EXCL)
      if(sha(regular(dest))!==sourceHashes.get(path))throw Error('Source changed during snapshot · '+path)
    }
  }catch(e){
    rmSync(target,{recursive:true,force:true})
    throw e
  }
  console.log('History-free review copy · '+relative('.',target))
}
