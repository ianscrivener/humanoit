import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {delimiter,join} from 'node:path'
import {test} from 'node:test'
import {gcloudToken} from '../../services/gcloud.mjs'

test('the gcloud token is read from the command on every platform',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'humanoit-gcloud-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const windows=process.platform==='win32'
  // gcloud ships as a .cmd script on Windows and as a shell script elsewhere
  if(windows)await writeFile(join(dir,'gcloud.cmd'),'@echo test-token %*\r\n')
  else await writeFile(join(dir,'gcloud'),'#!/bin/sh\necho test-token "$@"\n',{mode:0o755})
  const name=Object.keys(process.env).find(k=>k.toUpperCase()==='PATH')
  const env={...process.env,[name]:dir+delimiter+process.env[name]}
  assert.equal(await gcloudToken({env}),'test-token auth print-access-token')
  await assert.rejects(gcloudToken({env,signal:AbortSignal.abort()}),/Sign in to gcloud/)
})
