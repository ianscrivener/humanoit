import assert from 'node:assert/strict'
import test from 'node:test'
import {sanitizeBakeReason} from '../../src/automation/bake-reason.js'

test('plain solver prose passes through, collapsed and bounded',()=>{
  assert.equal(sanitizeBakeReason('Unstable NeDO result at step 222'),'Unstable NeDO result at step 222')
  const detailed='Unstable NeDO result at step 222, largest displacement 25000 mm, 1 of 4 vertices lost'
  assert.equal(sanitizeBakeReason(detailed),detailed)
  assert.equal(sanitizeBakeReason('NeDO returned an unstable drape.'),'NeDO returned an unstable drape.')
  assert.equal(sanitizeBakeReason('The local cloth bake timed out.'),'The local cloth bake timed out.')
  assert.equal(sanitizeBakeReason('  line one\nline   two  '),'line one line two')
})

test('paths, URLs, oversized and non-string reasons stay generic',()=>{
  assert.equal(sanitizeBakeReason('spawn uv ENOENT /private/var/folders/seed'),undefined)
  assert.equal(sanitizeBakeReason('ENOENT: no such file or directory, lstat C:\\Users\\job'),undefined)
  assert.equal(sanitizeBakeReason('see https://example.org/trace for details'),undefined)
  assert.equal(sanitizeBakeReason('x'.repeat(161)),undefined)
  assert.equal(sanitizeBakeReason('   '),undefined)
  assert.equal(sanitizeBakeReason(undefined),undefined)
  assert.equal(sanitizeBakeReason(42),undefined)
})
