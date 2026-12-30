import {test} from 'node:test'
import assert from 'node:assert/strict'
import {HEAD} from '../../src/head/archive.js'
import {maxInput} from '../../src/automation/protocol.js'
import {CommandError} from '../../src/automation/errors.js'
import {stageHeadField,readHeadField,clearHeadField} from '../../src/automation/head-field.js'
import {densePackets,uploadHeadField} from '../../scripts/precision/dense-packets.mjs'

const mask=()=>({maskId:crypto.randomUUID()})
const blank=()=>new Float64Array(3*HEAD)
const packets=item=>[...densePackets(item.maskId,blank())]
const client=item=>({callTool:async({arguments:args})=>({structuredContent:stageHeadField(item,args)})})

test('head fields use four bounded packets with whole signed XYZ vectors in welded skin order',async()=>{
  const item=mask(),offsets=blank(),lengths=[]
  for(let i=0;i<offsets.length;i++)offsets[i]=((i*317)%8001-4000)/1000
  offsets.set([.001,-.256,-1.234],0)
  offsets.set([8,0,0],offsets.length-3)
  const fieldId=await uploadHeadField({async callTool({name,arguments:args}){
    assert.equal(name,'humanoit_stage_head_field')
    const message=JSON.stringify({name,id:crypto.randomUUID(),api:2,args})
    assert.ok(Buffer.byteLength(message)<maxInput)
    assert.equal(args.part,lengths.length)
    assert.equal(Object.hasOwn(args,'fieldId'),args.part!==0)
    lengths.push(args.data.length)
    if(!args.part)assert.deepEqual(Buffer.from(args.data.slice(0,8),'base64'),Buffer.from([1,0,0,255,46,251]))
    const result=stageHeadField(item,JSON.parse(message).args)
    assert.equal(result.received,lengths.length)
    assert.equal(result.complete,args.part===3)
    if(!result.complete)assert.throws(()=>readHeadField(item,result.fieldId),CommandError)
    return {structuredContent:result}
  }},item.maskId,offsets)
  assert.deepEqual(lengths,[49152,49152,49152,44936])
  assert.deepEqual(readHeadField(item,fieldId),Float32Array.from(offsets))
  const moved=readHeadField(item,fieldId)
  structuredClone(moved,{transfer:[moved.buffer]})
  assert.deepEqual(readHeadField(item,fieldId),Float32Array.from(offsets))
  clearHeadField(item)
  assert.throws(()=>readHeadField(item,fieldId),CommandError)
})

test('a new first packet replaces the previous upload and stale IDs cannot hijack it',async()=>{
  const item=mask(),sameId={...item},data=packets(item)
  const old=await uploadHeadField(client(item),item.maskId,blank())
  assert.throws(()=>readHeadField(sameId,old),CommandError)
  assert.throws(()=>readHeadField(item,crypto.randomUUID()),CommandError)
  const {fieldId}=stageHeadField(item,data[0])
  assert.notEqual(fieldId,old)
  assert.throws(()=>readHeadField(item,old),CommandError)
  for(const wrong of [{...data[1],fieldId:old},{...data[1],fieldId,maskId:crypto.randomUUID()}])
    assert.throws(()=>stageHeadField(item,wrong),CommandError)
  for(const packet of data.slice(1))stageHeadField(item,{...packet,fieldId})
  assert.throws(()=>stageHeadField(item,{...data[3],fieldId}),CommandError)
  assert.throws(()=>stageHeadField(item,{...data[0],fieldId}),CommandError)
  assert.equal(readHeadField(item,fieldId).length,HEAD*3)
  item.maskId=crypto.randomUUID()
  assert.throws(()=>readHeadField(item,fieldId),CommandError)
})

test('a missing ID, repeated or skipped part, unknown header or corrupt data invalidates a partial field',()=>{
  const item=mask(),data=packets(item)
  for(const change of [
    row=>delete row.fieldId,row=>row.part=2,row=>row.part=0,row=>row.part='1',
    row=>row.part=.5,row=>row.part=-1,row=>row.part=4,row=>row.extra=true,
    row=>row.data=NaN,row=>row.data=row.data.slice(0,-4),row=>row.data+='AAAA',
    row=>row.data='='+row.data.slice(1),row=>row.data='\n'+row.data.slice(1)
  ]){
    const {fieldId}=stageHeadField(item,data[0])
    const next={...data[1],fieldId}
    change(next)
    assert.throws(()=>stageHeadField(item,next),CommandError)
    assert.throws(()=>stageHeadField(item,{...data[1],fieldId}),CommandError)
    assert.throws(()=>readHeadField(item,fieldId),CommandError)
  }
  for(const row of [null,{},data[1],{...data[0],fieldId:crypto.randomUUID()},{...data[0],maskId:'invalid'}])
    assert.throws(()=>stageHeadField(item,row),CommandError)
})

test('a forged overlong vector fails in the receiving editor even in the last vertex of the final part',()=>{
  const item=mask(),data=packets(item)
  for(const xyz of [[8000,1,0],[-6000,0,-6000],[0,0,-32768]]){
    const {fieldId}=stageHeadField(item,data[0])
    for(const packet of data.slice(1,3))stageHeadField(item,{...packet,fieldId})
    const raw=Buffer.from(data[3].data,'base64')
    xyz.forEach((n,i)=>raw.writeInt16LE(n,raw.length-6+2*i))
    assert.throws(()=>stageHeadField(item,{...data[3],fieldId,data:raw.toString('base64')}),/8 mm/)
    assert.throws(()=>stageHeadField(item,{...data[3],fieldId}),CommandError)
    assert.throws(()=>readHeadField(item,fieldId),CommandError)
  }
})

test('sender checks all source vectors before sending and keeps quantization within 8 mm',async()=>{
  const item=mask(),offsets=blank()
  for(const invalid of [null,new DataView(offsets.buffer),offsets.subarray(3),[],new Array(HEAD*3)])
    assert.throws(()=>densePackets(item.maskId,invalid).next())
  assert.throws(()=>densePackets('invalid',offsets).next())
  for(const triple of [[8.00001,0,0],[6,6,0],[NaN,0,0],[0,Infinity,0],[0,0,'0']]){
    const bad=Array.from(offsets)
    bad.splice(-3,3,...triple)
    assert.throws(()=>densePackets(item.maskId,bad).next(),/vertex 24048/)
  }
  offsets.set([8/Math.sqrt(2),8/Math.sqrt(2),0])
  const fieldId=await uploadHeadField(client(item),item.maskId,offsets)
  const xyz=readHeadField(item,fieldId).subarray(0,3)
  assert.ok(Math.hypot(...xyz)<=8)
  assert.ok(xyz.every((v,i)=>Math.abs(v-offsets[i])<.001))
})

test('client stops on an interrupted transfer or inconsistent receipt without retrying',async()=>{
  const item=mask()
  for(const error of [()=>({isError:true}),()=>({}),row=>({structuredContent:{...row,fieldId:crypto.randomUUID()}}),
    row=>({structuredContent:{...row,part:0}}),row=>({structuredContent:{...row,complete:true}})]){
    let calls=0
    await assert.rejects(uploadHeadField({async callTool({arguments:args}){
      const row=stageHeadField(item,args)
      return ++calls===2?error(row):{structuredContent:row}
    }},item.maskId,blank()))
    assert.equal(calls,2)
  }
})

test('a lower preview distance limit applies before and after rounding each component',async()=>{
  const item=mask(),offsets=blank(),maxDistanceMm=4
  for(const limit of [0,-1,Infinity,NaN,'4',9])
    assert.throws(()=>densePackets(item.maskId,offsets,{maxDistanceMm:limit}).next())
  offsets.set([4.0001,0,0])
  assert.throws(()=>densePackets(item.maskId,offsets,{maxDistanceMm}).next())
  // The source lies inside 4 mm but ordinary rounding produces 4.00025 mm.
  offsets.set([3.9847,.3486,0])
  const fieldId=await uploadHeadField(client(item),item.maskId,offsets,{maxDistanceMm})
  assert.ok(Math.hypot(...readHeadField(item,fieldId).slice(0,3))<=maxDistanceMm)
})
