import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'

// Run the real bootstrap from a folder containing spaces, with stand-ins for
// the two expensive steps. Neither npm nor a browser is available on PATH.
async function fixture(t){
  const cwd=await mkdtemp(join(tmpdir(),'Humanoit launch '))
  t.after(()=>rm(cwd,{recursive:true,force:true}))
  await mkdir(join(cwd,'scripts'))
  await copyFile(new URL('../../scripts/launch-editor.mjs',import.meta.url),join(cwd,'scripts/launch-editor.mjs'))
  const put=(name,text='')=>writeFile(join(cwd,name),text)
  await put('scripts/start-editor.mjs',`
    import {existsSync} from 'node:fs'
    export function editorHome(){return existsSync('configured')}
    export async function startEditor(){
      if(!editorHome())throw Error('Missing local files')
      if(existsSync('occupied'))throw Error('Port occupied')
      await new Promise(resolve=>setImmediate(resolve))
      console.log('Ready')
      return 'http://localhost:5848/editor'
    }
  `)
  const run=()=>spawnSync(process.execPath,['--input-type=module','-e',
    "import {launch} from './scripts/launch-editor.mjs'; await launch({open:url=>console.log('Open',url)})"],
    {cwd,env:{...process.env,PATH:''},encoding:'utf8',input:'',timeout:10000})
  return {cwd,put,run}
}

test('first run stops without consent, passes no terms flag and can resume setup',async t=>{
  const {cwd,put,run}=await fixture(t)
  assert.match(run().stderr,/terminal to approve setup/)
  await mkdir(join(cwd,'node_modules/vite'),{recursive:true})
  await put('node_modules/vite/package.json','{}')
  await put('node_modules/.package-lock.json','{}')
  await put('scripts/local-setup.mjs',`
    import {existsSync,writeFileSync} from 'node:fs'
    if(JSON.stringify(process.argv.slice(2))!=='["--yes"]')throw Error('Unexpected setup arguments')
    console.log('Asked to download')
    if(!existsSync('consent'))process.exit(1)
    writeFileSync('configured','')
  `)
  const refused=run()
  assert.equal(refused.status,1)
  assert.match(refused.stdout,/Asked to download/)
  assert.doesNotMatch(refused.stdout,/Ready|Open /)
  await put('consent')
  const first=run()
  assert.equal(first.status,0,first.stderr)
  assert.match(first.stdout,/Asked to download/)
  assert.match(first.stdout,/Ready\s+Open http:\/\/localhost:5848\/editor/)
  await rm(join(cwd,'scripts/local-setup.mjs'))
  const offline=run()
  assert.equal(offline.status,0,offline.stderr)
  assert.match(offline.stdout,/Ready\s+Open http:\/\/localhost:5848\/editor/)
  await put('occupied')
  const failed=run()
  assert.match(failed.stderr,/Port occupied/)
  assert.doesNotMatch(failed.stdout,/Open /)
})
