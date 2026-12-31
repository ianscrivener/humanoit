import assert from 'node:assert/strict'
import test from 'node:test'
import {strToU8,zipSync} from 'fflate'
import {fixtures} from '../../src/accessories/catalog.mjs'
import {encodeSet} from '../../src/accessories/contract.mjs'
import {validate} from '../../src/platform/project-file.js'
import {browserProjects,digest} from '../../src/platform/web/projects.js'

const json=x=>strToU8(JSON.stringify(x))

test('project validation admits three fixture types and rejects missing, altered and invalid accessory records before writing',async()=>{
  const items=fixtures()
  const bytes=encodeSet(items)
  const doc={preset:'neutral',accessoriesHash:await digest(bytes)}
  const files={'project.json':json(doc),'accessories.json':bytes}
  assert.equal(await validate(zipSync(files),digest),false) // no thumbnail
  let opens=0
  const store=browserProjects({name:'test',getFileHandle(){opens++;throw Error('Unexpected write attempt.')}},'test')
  const refuse=async files=>assert.rejects(store.save('Check.humanoit',zipSync(files)),{status:400})
  await refuse({'project.json':json(doc)})
  await refuse({...files,'accessories.json':json([])})
  await refuse({...files,'project.json':json({preset:'neutral'})})
  items[1].parts[0].weights[0]=.2
  const invalid=json(items)
  await refuse({'project.json':json({...doc,accessoriesHash:await digest(invalid)}),'accessories.json':invalid})
  assert.equal(opens,0)
})

test('project admission checks the source slot, original bytes and attachment digest together',async()=>{
  const [item]=fixtures()
  const asset=strToU8('synthetic source')
  const id=await digest(asset)
  const attachments={sourceMesh:{id}}
  item.source={name:'Fixture',slot:'sourceMesh',sha256:id}
  const records=encodeSet([item],attachments)
  const doc={preset:'neutral',attachments,accessoriesHash:await digest(records)}
  const key='assets/'+id
  const files={'project.json':json(doc),'accessories.json':records,[key]:asset}
  await validate(zipSync(files),digest)
  await assert.rejects(validate(zipSync({...files,[key]:strToU8('changed')}),digest),{status:400})
  const changed=json({...doc,attachments:{other:{id}}})
  await assert.rejects(validate(zipSync({...files,'project.json':changed}),digest),{status:400})
})
