import test from 'node:test'
import assert from 'node:assert/strict'
import {readArray} from '../../src/character/arrays.js'
import {packMouth} from '../../scripts/character-runtime/procedural-mouth.mjs'

// Tiny synthetic layout. Vertex 6 is used only in a mixed triangle.
// Two rows following the dental set stand in for the eye and lash data.
function fixture(float=false){
  const layer={offset:0,rank:2,rows:21,cols:2,float,wide:false}
  const decoder=float?Float32Array:Int16Array
  const layers=Buffer.alloc(16+42*decoder.BYTES_PER_ELEMENT)
  new decoder(layers.buffer,layers.byteOffset+16,42).fill(45)
  const blocks=[layers],parameters={}
  const head={
    fit:[1,0,0,1, 0,1,0,2, 0,0,1,3],jointNames:['a','b'],
    patches:[{id:'mouth',origin:[1.1,2.2,3.3],ids:Uint16Array.of(4,5,6,7,8,9,10)}],
    mean:Float32Array.from({length:33},(_,i)=>i),
    attachments:Float32Array.from({length:27},(_,i)=>80+i),
    fitAttachments:Float32Array.from({length:24},(_,i)=>100+i),
    skinOffsets:Uint32Array.from({length:12},(_,i)=>i),
    skinIds:Uint16Array.from({length:11},(_,i)=>i%2),
    skinWeights:new Float32Array(11).fill(1),
    parents:Uint16Array.of(0,0)
  }
  for(const [name,type] of Object.entries({attachments:'f4',fitAttachments:'f4',
    skinOffsets:'u4',skinIds:'u2',skinWeights:'f4',parents:'u2'})){
    const data=head[name]
    parameters[name]=[type,Buffer.concat(blocks).length,data.length]
    blocks.push(Buffer.from(data.buffer),Buffer.alloc((4-data.byteLength%4)%4))
  }
  const source=Buffer.concat([...blocks,Buffer.from('discarded tail')])
  const layout={teeth:[0,2,4, 1,2,3, 4,5,6, 1,3,5],toothUV:[0,.4, 1,.7, 0,.3, 1,.8, 0,.1, 1,.9, 0,.5]}
  const face={parameters,layerBytes:layers.length,student:[layer],petiteFrame:head.fit}
  const spec={portrait:{layout},face,body:{headCount:2}}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(spec))],['face.student',source]])
  const mesh={positions:Float32Array.of(.25,.5,.75, .5,.5,.75, .25,.75,.75, .5,.75,.75),
    triangles:Uint16Array.of(0,1,3, 0,3,2),uv:Float32Array.of(.25,.4, .75,.4, .25,.5, .75,.5)}
  const binding=[[[1,1]],[[1,.75],[0,.25]],[[0,.5],[1,.5]],[[1,1]]]
  return {model:{assets,head},source,mesh,binding}
}

for(const float of [false,true])test('replace the lining in a '+(float?'floating-point':'quantized')+' profile',()=>{
  const {model,source,mesh,binding}=fixture(float)
  const old=Buffer.from(source),{assets,head}=model
  const result=packMouth(model,mesh,binding)
  assert.deepEqual(result,{points:4,removed:3,triangles:2,cleared:4})
  assert.deepEqual(source,old)
  const bytes=assets.get('face.student')
  const {face,portrait:{layout}}=JSON.parse(assets.get('model.json'))
  assert.equal(layout.proceduralMouth,1)
  assert.deepEqual(layout.mouthPivot,head.patches[0].origin)
  assert.deepEqual(layout.mouthFitPivot,[21,22,23])
  assert.deepEqual(layout.teeth,[1,3,5, 0,2,6, 0,6,4])
  assert.ok(!bytes.includes('discarded tail'))
  const read=name=>readArray(bytes,face.parameters[name])
  const points=read('attachments'),fit=read('fitAttachments')
  const offsets=read('skinOffsets'),ids=read('skinIds'),weights=read('skinWeights')
  const decoder=readArray(bytes,[float?'f4':'i2',16,42])
  assert.deepEqual(read('parents'),head.parents)
  assert.deepEqual(points.slice(0,3),Float32Array.of(24,48,72))
  assert.deepEqual(points.slice(18,21),Float32Array.of(49,73,72))
  assert.deepEqual(offsets,Uint32Array.of(0,1,2,3,4,6,7,9,10,11,12,13))
  for(let i=0;i<9;i++){
    const slot=i<7&&i%2===0
    if(slot){
      assert.deepEqual(layout.toothUV.slice(2*i,2*i+2),Array.from(mesh.uv.slice(i,i+2)))
      assert.deepEqual(fit.slice(3*i,3*i+3),points.slice(3*i,3*i+3))
    }
    else{
      assert.deepEqual(points.slice(3*i,3*i+3),head.attachments.slice(3*i,3*i+3))
      assert.deepEqual(fit.slice(3*i,3*i+3),head.fitAttachments.slice(3*i,3*i+3))
    }
    const row=[]
    for(let j=offsets[2+i];j<offsets[3+i];j++)row.push([ids[j],weights[j]])
    assert.deepEqual(row,slot?binding[i/2]:[[i%2,1]])
    if(i<7)for(let j=3*i;j<3*i+3;j++){
      assert.equal(decoder[j],slot?0:45)
      assert.equal(decoder[21+j],slot?0:45)
    }
  }
  assert.throws(()=>packMouth(model,mesh,binding),/already uses/)
})

test('bad coverage, a malformed frame or broken skin leaves both assets untouched',()=>{
  const {model,mesh,binding}=fixture()
  const {assets}=model,expected=new Map(assets)
  assert.throws(()=>packMouth(model,{...mesh,triangles:Uint16Array.of(0,1,2)},binding),/surface/)
  assert.throws(()=>packMouth(model,mesh,[...binding.slice(0,3),[[1,.3]]]),/weight sum/)
  model.head.fit.fill(0)
  assert.throws(()=>packMouth(model,mesh,binding),/attachment frame/)
  assert.deepEqual(assets,expected)
})
