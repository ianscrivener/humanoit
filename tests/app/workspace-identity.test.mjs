import assert from 'node:assert/strict'
import test from 'node:test'
import {readTabWorkspace,rememberTabWorkspace,tabSavedProject,workspaceFileTarget} from '../../src/app/workspace-identity.js'

function storage(){
  const values=new Map()
  return {
    getItem:key=>values.get(key)??null,
    setItem:(key,value)=>values.set(key,String(value)),
    removeItem:key=>values.delete(key)
  }
}

test('separate tab workspaces ignore the browser-wide last project',()=>{
  const tabA=storage(),tabB=storage(),localStorage=storage()
  const projectA={file:'Project A.humanoit',folderId:'folder-a'}
  const projectB={file:'Project B.humanoit',folderId:'folder-projectB'}
  localStorage.setItem('humanoit.workspace',JSON.stringify(projectB))
  rememberTabWorkspace(projectA,tabA)

  assert.deepEqual(readTabWorkspace(null,tabA),projectA)
  assert.equal(readTabWorkspace(null,tabB),null)
  rememberTabWorkspace(projectB,tabB)
  assert.deepEqual(readTabWorkspace(null,tabA),projectA)
  assert.deepEqual(readTabWorkspace(null,tabB),projectB)
})

test('history state wins for this tab and folder identity never follows a moved filename',()=>{
  const storageA=storage()
  const projectA={file:'Project A.humanoit',folderId:'folder-a'}
  const projectB={file:'Project B.humanoit',folderId:'folder-c'}
  rememberTabWorkspace(projectB,storageA)
  assert.deepEqual(readTabWorkspace({workspace:projectA},storageA),projectA)

  assert.equal(workspaceFileTarget(projectB,'folder-h'),null)
  assert.deepEqual(workspaceFileTarget({file:projectB.file,folderId:'folder-h'},'folder-h'),
    {file:projectB.file,folderId:'folder-h'})
  assert.deepEqual(workspaceFileTarget({file:projectB.file},'folder-h',{allowCurrentFolder:true}),
    {file:projectB.file,folderId:'folder-h'})
  assert.equal(workspaceFileTarget({file:projectB.file},'folder-h'),null)
  assert.deepEqual(workspaceFileTarget({file:projectB.file},undefined,{allowCurrentFolder:true}),
    {file:projectB.file,folderId:undefined})
  assert.equal(workspaceFileTarget({file:projectB.file},undefined),null)
})

test('a local server record without a folder ID reopens after a reload',()=>{
  const tab=storage(),file='Local.humanoit'
  const expected={file,folderId:undefined}
  rememberTabWorkspace({file,folderId:undefined},tab)

  const stored=readTabWorkspace(null,tab)
  assert.deepEqual(workspaceFileTarget(stored,undefined,{source:'local'}),expected)
  const fromHistory=readTabWorkspace({workspace:{file,folderId:undefined}},storage())
  assert.deepEqual(workspaceFileTarget(fromHistory,undefined,{source:'local'}),expected)

  for(const source of [null,'browser','companion'])
    assert.equal(workspaceFileTarget(stored,undefined,{source}),null)
  assert.equal(workspaceFileTarget({file,folderId:'folder-a'},undefined,{source:'local'}),null)
})

test('a browser-wide saved project is not automatic startup state',()=>{
  const records=[{id:'global-last-save'},{id:'tab-owned-save'}]
  assert.equal(tabSavedProject(null,records),null)
  assert.equal(tabSavedProject({file:'another-tab.humanoit'},records),null)
  assert.equal(tabSavedProject({id:'tab-owned-save'},records),records[1])
})

test('a new window ignores copied session data but keeps its own history on reload',()=>{
  const copied=storage(),opener={}
  rememberTabWorkspace({file:'A.humanoit',folderId:'test'},copied)
  assert.equal(readTabWorkspace(null,copied,opener),null)
  const workspace={file:'B.humanoit',folderId:'test'}
  assert.deepEqual(readTabWorkspace({workspace},copied,opener),workspace)
})
