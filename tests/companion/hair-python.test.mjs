import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {installManagedPython,pythonTargets,version} from '../../services/managed-python.mjs'
import {
  hairPython,hairPythonDownloadBytes,hairPythonSupported,hairPythonUnsupportedReason,
  installHairPython,supportsHairCuda
} from '../../services/safe-hair-python.mjs'

async function sandbox(t){
  const home=await mkdtemp(join(tmpdir(),'hair bootstrap '))
  const previous=process.env.HUMANOIT_HOME
  process.env.HUMANOIT_HOME=home
  t.after(()=>{
    if(previous===undefined)delete process.env.HUMANOIT_HOME
    else process.env.HUMANOIT_HOME=previous
    return rm(home,{recursive:true,force:true})
  })
  return home
}

test('Hair setup uses only the private environment and supported OS and CPU combinations',()=>{
  const home=join(tmpdir(),'Application Support','Humanoit Hair')
  assert.equal(hairPython(home,'darwin'),join(home,'env','.venv','bin','python'))
  assert.equal(hairPython(home,'win32'),join(home,'env','.venv','Scripts','python.exe'))
  for(const arch of ['arm64','x64']){
    assert.equal(hairPythonUnsupportedReason('darwin',arch,'23.0.0'),'')
    assert.match(hairPythonUnsupportedReason('darwin',arch,'22.6.0'),/macOS 14/)
  }
  assert.equal(hairPythonUnsupportedReason('win32','x64','10.0.22631'),'')
  assert.match(hairPythonUnsupportedReason('win32','x64','6.3.9600'),/Windows 10/)
  assert.ok(hairPythonUnsupportedReason('win32','arm64','10.0.22000'))
  assert.ok(hairPythonUnsupportedReason('linux','x64','6.1'))
  assert.equal(hairPythonSupported(),!hairPythonUnsupportedReason())
  if(hairPythonSupported())assert.ok(hairPythonDownloadBytes()>300e6)
})

test('Windows selects the CUDA wheel only for supported NVIDIA drivers and default GPUs',()=>{
  for(const output of ['572.61, 7.5','591.44, 12.0\r\n591.44, 8.6\r\n'])assert.ok(supportsHairCuda(output))
  for(const output of ['','N/A','572.60, 8.6','591.44, 6.1','591.44, 6.1\n591.44, 8.9','591.44, N/A'])
    assert.equal(supportsHairCuda(output),false)
})

test('per-target wheels use exact SHA-256 pins and source URLs and contain every direct dependency',async()=>{
  for(const target of ['macos-arm64','macos-x64','windows-x64','windows-cuda']){
    const data=await readFile(new URL('../../services/hair-python/'+target+'.txt',import.meta.url),'utf8')
    const files=new Map()
    for(const line of data.trim().split(/\r?\n/)){
      if(line.startsWith('#'))continue
      assert.match(line,/^https:\/\/\S+\.whl --hash=sha256:[a-f0-9]{64}$/)
      const url=new URL(line.split(' ')[0])
      const wheel=decodeURIComponent(url.pathname.split('/').at(-1))
      const name=wheel.split('-')[0]
      const cudaTorch=target==='windows-cuda'&&name==='torch'
      assert.equal(url.hostname,cudaTorch?'download-r2.pytorch.org':'files.pythonhosted.org')
      assert.ok(!files.has(name),name+' appears twice on '+target)
      files.set(name,wheel)
      if(target.startsWith('windows'))assert.match(wheel,/-(win_amd64|any)\.whl$/)
      else assert.match(wheel,target==='macos-arm64'?/(?:_arm64|_universal2|-any)\.whl$/:/(?:_x86_64|_universal2|-any)\.whl$/)
    }
    for(const pkg of ['torch','trimesh','embreex','scipy','numpy','mediapipe','opencv_contrib_python',
      'transformers','safetensors','scikit_image','pillow','omegaconf','rtree'])
      assert.ok(files.has(pkg),target+' missing '+pkg)
    assert.equal(files.has('msvc_runtime'),target.startsWith('windows'))
    assert.equal(files.get('torch').includes('+cu128'),target==='windows-cuda')
    if(target==='macos-x64'){
      assert.match(files.get('torch'),/^torch-2\.2\.2-/)
      assert.match(files.get('numpy'),/^numpy-1\./)
    }
  }
})

test('hair setup distinguishes blocked downloads from storage failures without exposing private details',{
  skip:!hairPythonSupported()
},async t=>{
  const home=await sandbox(t)
  const request=t.mock.method(globalThis,'fetch',async()=>{throw new TypeError('private proxy address')})
  await assert.rejects(installHairPython(home),error=>{
    assert.match(error.message,/github\.com and release-assets\.githubusercontent\.com/)
    assert.doesNotMatch(error.message,/private proxy|disk space/)
    assert.ok(!error.message.includes(home))
    assert.ok(error.message.includes(join('HUMANOIT_HOME','Tools','uv-'+version)))
    assert.ok(error.message.includes('https://github.com/astral-sh/uv/releases/download/'+version+'/'))
    return true
  })
  request.mock.mockImplementation(async()=>new Response(null,{status:403}))
  await assert.rejects(installHairPython(home),error=>{
    assert.match(error.message,/HTTP 403/)
    assert.ok(error.message.includes(request.mock.calls[0].arguments[0]))
    return true
  })
  assert.deepEqual(await readdir(join(home,'env')),[])
})

test('a truncated installer is rejected before execution and leaves existing data intact',async t=>{
  const home=await sandbox(t)
  const fixture=join(home,'original')
  await writeFile(fixture,'keep')
  const calls=[]
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url)
    return new Response('truncated')
  })
  await assert.rejects(installHairPython(home),hairPythonSupported()?/integrity check/:/requires|needs/)
  assert.equal(await readFile(fixture,'utf8'),'keep')
  assert.equal(calls.length,hairPythonSupported()?1:0)
  if(hairPythonSupported()){
    assert.match(calls[0],/^https:\/\/github.com\/astral-sh\/uv\/releases\/download\//)
    assert.deepEqual(await readdir(join(home,'env')),[])
  }
})

const platform=process.platform+'-'+process.arch
test('manual installer rejects wrong bytes and links, then stages only the verified copy without a download',{
  skip:!pythonTargets[platform]
},async t=>{
  const home=await sandbox(t)
  const target=pythonTargets[platform],bytes=Buffer.from('synthetic archive')
  // Only replace pins in this test process. Stop before running tar.
  pythonTargets[platform]={...target,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}
  t.after(()=>{pythonTargets[platform]=target})
  const folder=join(home,'Tools','uv-'+version),file=join(folder,target.archive)
  await mkdir(folder,{recursive:true})
  const request=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected download')})
  const stages=[]
  const setup=()=>installManagedPython(home,{progress({message}){
    stages.push(message)
    if(message==='Unpacking the Python installer'){
      const env=join(home,'env'),[work]=readdirSync(env)
      assert.deepEqual(readFileSync(join(env,work,target.archive)),bytes)
      throw Error('verified test copy')
    }
  }})
  await writeFile(file,'short')
  await assert.rejects(setup(),/Unexpected Python installer size/)
  const corrupt=Buffer.alloc(bytes.length)
  await writeFile(file,corrupt)
  await assert.rejects(setup(),error=>{
    assert.match(error.message,/integrity check/)
    assert.ok(!error.message.includes(home))
    return true
  })
  assert.deepEqual(await readFile(file),corrupt)
  await rm(file)
  if(process.platform!=='win32'){
    const elsewhere=join(home,'outside')
    await writeFile(elsewhere,bytes)
    await symlink(elsewhere,file)
    await assert.rejects(setup(),/regular file/)
    await rm(file)
  }
  assert.ok(stages.every(message=>message==='Checking the local Python installer'))
  await writeFile(file,bytes)
  await assert.rejects(setup(),/verified test copy/)
  assert.deepEqual(await readFile(file),bytes)
  assert.deepEqual(await readdir(join(home,'env')),[])
  assert.equal(request.mock.callCount(),0)
})
