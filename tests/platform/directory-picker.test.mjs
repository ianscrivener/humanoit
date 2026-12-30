import test from 'node:test'
import assert from 'node:assert/strict'
import {directoryPicker} from '../../src/platform/directory-picker.js'

test('same-scope repeated clicks continue the existing native chooser exactly once',async()=>{
  let openCount=0,choose
  const open=()=>{openCount++;return new Promise(resolve=>{choose=resolve})}
  const first=directoryPicker('import-read',open)
  const second=directoryPicker('import-read',open)
  assert.equal(first,second)
  assert.equal(openCount,1)
  choose({name:'Approved source'})
  assert.equal(await first,await second)
  assert.equal(openCount,1)
})
test('a read-only picker never supplies a read-write request or opens a second native dialog',async()=>{
  let choose,readwriteCalls=0
  const pending=directoryPicker('import-read',()=>new Promise(resolve=>{choose=resolve}))
  await assert.rejects(directoryPicker('workspace-readwrite',()=>{readwriteCalls++;return {}}),{name:'PickerAlreadyActiveError'})
  assert.equal(readwriteCalls,0)
  choose('read-only')
  assert.equal(await pending,'read-only')
  assert.equal(await directoryPicker('workspace-readwrite',()=>{readwriteCalls++;return 'separate selection'}),'separate selection')
  assert.equal(readwriteCalls,1)
})
test('cancelled and failed native choosers clear ownership without retrying',async()=>{
  let count=0
  await assert.rejects(directoryPicker('a',()=>{count++;return Promise.reject(new DOMException('Cancelled','AbortError'))}),{name:'AbortError'})
  assert.equal(count,1)
  await assert.rejects(directoryPicker('a',()=>{throw Error('native failure')}),/native failure/)
  assert.equal(await directoryPicker('a',()=>{count++;return 'next explicit click'}),'next explicit click')
  assert.equal(count,2)
})
