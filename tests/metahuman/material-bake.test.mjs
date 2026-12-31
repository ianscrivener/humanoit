// Graphs made of plain objects, without packages.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createBaker,bakeLimits,linearByte,srgbByte} from '../../src/metahuman/material-bake.js'

const e=(kind,values={},texture)=>({cls:'MaterialExpression'+kind,values,path:()=>texture})
const w=(node,more)=>({node,output:0,...more})
const c=R=>e('Constant',{R})
const rgb=(R,G,B)=>e('Constant3Vector',{Constant:{R,G,B,A:1}})
const sample=(more,texture='t')=>e('TextureSample',more,texture)
const uv=more=>e('TextureCoordinate',more)
const graphOf=(nodes,functions={})=>({node:k=>nodes[k],
  outputs:Object.keys(nodes).map(Number).filter(k=>nodes[k].cls.endsWith('FunctionOutput')),
  call:node=>functions[node.values.name]})
const picture=(rows,{channels=4,srgb=false,depth=8}={})=>{
  const height=rows.length,width=rows[0].length
  return {width,height,channels,depth,srgb,changed:[],data:(depth===16?Uint16Array:Uint8Array).from(rows.flat(2))}
}
// Two columns of different colours.
const two=picture([[[0,0,0,255],[255,255,255,255]]])
const one=picture([[[51,102,153,255],[51,102,153,255]]])
function make(nodes,{values={},textures={t:two},functions,limits,loads=[]}={}){
  const lookup=name=>name in values?{value:values[name]}:undefined
  return createBaker({graph:graphOf(nodes,functions),limits:limits&&{...bakeLimits,...limits},
    parameters:{scalar:lookup,vector:lookup,switch:lookup,texture:lookup},
    load:async path=>{loads.push(path);return textures[path]}})
}
async function bake(nodes,{channels=1,side=1,encode=linearByte,unset,from=w(1),...options}={}){
  const out=await make(nodes,options).bake(from,{side,channels,encode,unset})
  return Array.from(out.data)
}
const notes=async(nodes,options)=>(await make(nodes,options).bake(w(1),{side:1,channels:1,encode:linearByte})).notes
// The bytes of numbers from 0 to 1.
const bytes=(...x)=>x.map(linearByte)

test('every expression gives its number, with the defaults of the class',async()=>{
  const cases=[
    ['constant',{1:c(.2)},[.2]],
    ['constant without a value',{1:e('Constant')},[0]],
    ['two channels',{1:e('AppendVector',{A:w(2),B:w(3)}),2:e('Constant2Vector',{R:.2,G:.4}),3:c(.6)},[.2,.4,.6]],
    ['three channels',{1:rgb(.2,.4,.6)},[.2,.4,.6]],
    ['four channels',{1:e('ComponentMask',{Input:w(2),A:true}),2:e('Constant4Vector',{Constant:{R:0,G:0,B:0,A:.4}})},[.4]],
    ['scalar parameter',{1:e('ScalarParameter',{ParameterName:'x',DefaultValue:.2})},[.2]],
    ['set scalar parameter',{1:e('ScalarParameter',{ParameterName:'x',DefaultValue:.2})},[.6],{x:.6}],
    ['vector parameter',{1:e('ComponentMask',{Input:w(2),G:true}),
      2:e('VectorParameter',{ParameterName:'v',DefaultValue:{R:0,G:.4,B:0,A:0}})},[.4]],
    ['reroute',{1:e('Reroute',{Input:w(2)}),2:c(.2)},[.2]],
    ['add',{1:e('Add')},[1]],
    ['add constants',{1:e('Add',{ConstA:.2,ConstB:.4})},[.6]],
    ['subtract',{1:e('Subtract')},[0]],
    ['subtract from one',{1:e('Subtract',{B:w(2)}),2:c(.2)},[.8]],
    ['multiply',{1:e('Multiply',{A:w(2)}),2:c(.2)},[.2]],
    ['multiply without inputs',{1:e('Multiply')},[0]],
    ['divide',{1:e('Divide')},[.5]],
    ['divide by zero',{1:e('Divide',{ConstB:0})},[0]],
    ['max',{1:e('Max',{A:w(2),ConstB:.4}),2:c(.2)},[.4]],
    ['power',{1:e('Power',{Base:w(2)}),2:c(.5)},[.25]],
    ['one minus',{1:e('OneMinus',{Input:w(2)}),2:c(.2)},[.8]],
    ['saturate',{1:e('Saturate',{Input:w(2)}),2:c(3)},[1]],
    ['mix',{1:e('LinearInterpolate')},[.5]],
    ['mix by alpha',{1:e('LinearInterpolate',{ConstA:.2,ConstB:.6,ConstAlpha:.25})},[.3]],
    ['mask of the connection',{1:e('Reroute',{Input:w(2,{mask:[2]})}),2:rgb(.2,.4,.6)},[.6]],
    ['grey',{1:e('Desaturation',{Input:w(2)}),2:rgb(1,0,0)},[.3]],
    ['half grey',{1:e('Desaturation',{Input:w(2),Fraction:w(3)}),2:rgb(1,0,0),3:c(.5)},[.65,.15,.15]]
  ]
  for(const [label,nodes,expected,values] of cases)
    assert.deepEqual(await bake(nodes,{channels:expected.length,values}),bytes(...expected),label)
})

test('an If takes the side of the comparison, and greater for equal without its own',async()=>{
  const run=(a,b,more={})=>bake({1:e('If',{A:w(2),B:w(3),AGreaterThanB:w(4),ALessThanB:w(5),...more}),
    2:c(a),3:c(b),4:c(.2),5:c(.4),6:c(.6)})
  assert.deepEqual(await run(1,0),bytes(.2))
  assert.deepEqual(await run(0,1),bytes(.4))
  assert.deepEqual(await run(1,1),bytes(.2))
  assert.deepEqual(await run(1,1,{AEqualsB:w(6)}),bytes(.6))
  assert.deepEqual(await run(.5,.6,{EqualsThreshold:.2}),bytes(.2))
})

test('a static switch follows its value and reads only that side',async()=>{
  const nodes=DefaultValue=>({1:e('StaticSwitchParameter',{ParameterName:'s',DefaultValue,A:w(2),B:w(3)}),2:c(.2),3:c(.4)})
  assert.deepEqual(await bake(nodes(true)),bytes(.2))
  assert.deepEqual(await bake(nodes(false)),bytes(.4))
  assert.deepEqual(await bake(nodes(undefined)),bytes(.4))
  assert.deepEqual(await bake(nodes(false),{values:{s:true}}),bytes(.2))
})

const call=(name,inputs=[])=>e('MaterialFunctionCall',{name,FunctionOutputs:[{ExpressionOutputId:'out'}],FunctionInputs:inputs})
const functionOf=nodes=>graphOf({1:e('FunctionOutput',{Id:'out',A:w(2)}),...nodes})

test('a function takes its inputs from the call',async()=>{
  const functions={f:functionOf({2:e('OneMinus',{Input:w(3)}),3:e('FunctionInput',{Id:'in'})})}
  assert.deepEqual(await bake({1:call('f',[{ExpressionInputId:'in',Input:w(2)}]),2:c(.2)},{functions}),bytes(.8))
  await assert.rejects(bake({1:call('f')},{functions}),/input of a function is not connected/)
})

test('a function is entered once, not once for every strip',async()=>{
  const inner=functionOf({2:e('OneMinus',{Input:w(3)}),3:c(.2)})
  let entered=0
  const functions={get f(){entered++;return inner}}
  await bake({1:call('f')},{functions,side:40})
  assert.equal(entered,1)
})

test('textures of one channel and of 16 bits are read by pixel and in the mean',async()=>{
  const options=t=>({textures:{t},side:2,channels:3})
  const scaled={2:uv({UTiling:2})}
  const grey=picture([[[51],[204]]],{channels:1})
  assert.deepEqual(await bake({1:sample()},options(grey)),[51,51,51,204,204,204,51,51,51,204,204,204])
  assert.deepEqual(await bake(at(w(2),scaled),options(grey)),Array(12).fill(128))
  const deep=picture([[[13107,26214,39321,65535],[52428,39321,26214,13107]]],{depth:16})
  assert.deepEqual(await bake({1:sample()},options(deep)),[51,102,153,204,153,102,51,102,153,204,153,102])
  assert.deepEqual((await bake(at(w(2),scaled),options(deep))).slice(0,3),[128,128,128])
  // The fourth channel is alpha.
  assert.deepEqual(await read({1:e('ComponentMask',{Input:w(2),A:true}),2:sample()},{textures:{t:deep}}),[255,51])
})

test('a texture at a stated mip level gives the mean, with a note',async()=>{
  const nodes={1:sample({MipValueMode:'TMVM_MipLevel'})}
  assert.deepEqual(await read(nodes),mean)
  assert.match((await notes(nodes))[0],/reduced texture/)
})

test('a texture which comes from another expression is refused',async()=>{
  await assert.rejects(bake({1:sample({TextureObject:w(2)}),2:c(.5)}),/texture comes from another expression/)
})

test('an expression which is not known fails only the output which needs it',async()=>{
  const baker=make({1:e('Fresnel'),2:c(.2)}),options={side:1,channels:1,encode:linearByte}
  await assert.rejects(baker.bake(w(1),options),/Fresnel is not supported/)
  assert.deepEqual(Array.from((await baker.bake(w(2),options)).data),bytes(.2))
})

test('an output which is not connected takes its constant or what is unset',async()=>{
  assert.deepEqual(await bake({},{from:{node:0,constant:[.2]}}),bytes(.2))
  assert.deepEqual(await bake({},{from:null,unset:.4}),bytes(.4))
  await assert.rejects(bake({},{from:null}),/Nothing is connected/)
})

test('a value which is not a finite number is refused',async()=>{
  for(const node of [e('Constant',{R:'long'}),c(NaN),e('Constant2Vector',{G:Infinity}),rgb(0,'1',0),
    e('ScalarParameter',{DefaultValue:'1'}),e('Add',{ConstA:'x'}),e('If',{EqualsThreshold:'x'})])
    await assert.rejects(bake({1:node}),/not a finite number|not connected/)
  await assert.rejects(bake({},{from:{node:0,constant:[NaN]}}),/not a finite number/)
})

test('no more than four channels are taken from an input',async()=>{
  await assert.rejects(bake({1:e('Reroute',{Input:w(2,{mask:[0,1,2,0,1]})}),2:rgb(.2,.4,.6)}),/More than four channels/)
})

test('rows of all strips are read once and in order',async()=>{
  const textures={t:picture(Array.from({length:40},(_,y)=>[[y,0,0,255]]))}
  const out=await bake({1:sample()},{textures,side:40,channels:3})
  assert.deepEqual(out.filter((_,i)=>i%(40*3)===0),Array.from({length:40},(_,y)=>y))
})

test('sRGB colours are combined linear and stored as sRGB',async()=>{
  const textures={t:picture([[[188,188,188,255],[0,0,0,255]]],{srgb:true})}
  assert.deepEqual(await bake({1:sample()},{textures,side:2,channels:3,encode:srgbByte}),[188,188,188,0,0,0,188,188,188,0,0,0])
  assert.deepEqual(await bake({1:sample()},{textures,side:2,channels:3}),[128,128,128,0,0,0,128,128,128,0,0,0])
})

// The bytes at the two sides of a texture of two columns.
const read=(nodes,options)=>bake(nodes,{side:2,...options}).then(x=>x.slice(0,2))
const plain=[0,255],mean=[128,128]
const at=(wire,nodes)=>({1:sample({Coordinates:wire}),...nodes})

test('a texture at the first UV set as it is, is read pixel by pixel',async()=>{
  assert.deepEqual(await read({1:sample()}),plain)
  assert.deepEqual(await read({1:sample({ConstCoordinate:0})}),plain)
  const unchanged=[
    {2:uv()},
    {2:e('Reroute',{Input:w(3)}),3:uv()},
    {2:e('ComponentMask',{Input:w(3),R:true,G:true}),3:uv()},
    {2:e('Multiply',{A:w(3)}),3:uv()},
    {2:e('Multiply',{A:w(3),B:w(4)}),3:uv(),4:c(1)},
    {2:e('Multiply',{A:w(4),B:w(3)}),3:uv(),4:e('ScalarParameter',{DefaultValue:1})},
    {2:e('StaticSwitchParameter',{DefaultValue:true,A:w(3),B:w(4)}),3:uv(),4:uv({CoordinateIndex:1})}
  ]
  for(const nodes of unchanged)assert.deepEqual(await read(at(w(2),nodes)),plain,nodes[2].cls)
})

test('coordinates which are scaled, turned or mirrored give the mean, with a note',async()=>{
  const changed=[
    {2:uv({UTiling:2})},
    {2:uv({UnMirrorU:true})},
    {2:uv({UnMirrorV:true})},
    {2:e('Multiply',{A:w(3),ConstB:2}),3:uv()},
    {2:e('ComponentMask',{Input:w(3),G:true}),3:uv()},
    {2:e('AppendVector',{A:w(3),B:w(5)}),3:e('DotProduct',{A:w(4),B:w(6)}),4:uv(),
      5:e('Cosine',{Input:w(4)}),6:e('Sine',{Input:w(4)})}
  ]
  for(const nodes of changed)assert.deepEqual(await read(at(w(2),nodes)),mean,nodes[2].cls)
  assert.deepEqual(await read(at(w(2,{mask:[0]}),{2:uv()})),mean)
  assert.match((await notes(at(w(2),changed[0])))[0],/mean colour/)
  // A rotation inside a function.
  const functions={turn:functionOf({2:e('Add',{A:w(3),B:w(4)}),3:e('Sine',{Input:w(4)}),4:uv()})}
  assert.deepEqual(await read(at(w(2),{2:call('turn')}),{functions}),mean)
})

test('another UV set or an unknown source fails the output',async()=>{
  const fails=(nodes,pattern,options)=>assert.rejects(bake(nodes,options),pattern)
  await fails(at(w(2),{2:uv({CoordinateIndex:1})}),/another UV set/)
  await fails({1:sample({ConstCoordinate:1})},/another UV set/)
  await fails(at(w(2),{2:e('WorldPosition')}),/come from WorldPosition/)
  await fails(at(w(2),{2:c(.5)}),/not known/)
  await fails(at(w(2),{2:call('gone')}),/function of an expression is not in the package/)
  await fails(at(w(2),{2:call('f')}),/another UV set/,{functions:{f:functionOf({2:uv({CoordinateIndex:1})})}})
  // An open input of a function takes its preview.
  await fails(at(w(2),{2:call('f')}),/another UV set/,{functions:{f:functionOf({
    2:e('Add',{A:w(3),B:w(4)}),3:uv(),4:e('FunctionInput',{Id:'in',Preview:w(5)}),5:uv({CoordinateIndex:1})})}})
  await fails(at(w(2),{2:e('StaticSwitchParameter',{A:w(3),B:w(4)}),3:uv(),4:uv({CoordinateIndex:1})}),/another UV set/)
})

test('a texture of one colour is the same at any coordinates',async()=>{
  for(const nodes of [{2:uv({CoordinateIndex:1})},{2:e('WorldPosition')},{2:uv({UTiling:9})},{2:call('gone')}])
    assert.deepEqual(await bake(at(w(2),nodes),{textures:{t:one},channels:3}),[51,102,153])
})

test('a loop is an ordinary error wherever it is',async()=>{
  const ordinary=pattern=>error=>!(error instanceof RangeError)&&pattern.test(error.message)
  const around={1:e('Add',{A:w(2)}),2:e('Add',{A:w(1)})}
  await assert.rejects(bake(around),ordinary(/loop/))
  await assert.rejects(make(around).samples(w(1),()=>{}),ordinary(/loop/))
  await assert.rejects(bake(at(w(2),{2:e('Add',{A:w(3)}),3:e('Add',{A:w(2)})})),ordinary(/loop/))
  const self=graphOf({1:e('FunctionOutput',{Id:'out',A:w(2)}),2:call('f')},{})
  self.call=()=>self
  const nodes={1:call('f')},functions={f:self}
  await assert.rejects(bake(nodes,{functions}),ordinary(/too many/))
  await assert.rejects(make(nodes,{functions}).samples(w(1),()=>{}),ordinary(/too many/))
  await assert.rejects(bake(at(w(2),{2:call('f')}),{functions}),ordinary(/too complex/))
})

test('a normal map which the colour graph reads fails that output',async()=>{
  await assert.rejects(bake({1:sample({SamplerType:'SAMPLERTYPE_Normal'})}),/normal map is read as a value/)
})

test('the work of one baker is limited',async()=>{
  const nodes={1:c(.2),2:c(.4)},baker=make(nodes,{limits:{work:64}})
  const options={side:8,channels:1,encode:linearByte}
  await baker.bake(w(1),options)
  await assert.rejects(baker.bake(w(2),options),/too much work/)
})

test('pixels which only lend their mean are not kept',async()=>{
  const loads=[],baker=make({1:sample({Coordinates:w(2)}),2:uv({UTiling:2}),3:sample(),4:sample({},'u')},
    {textures:{t:two,u:one},loads})
  const run=node=>baker.bake(w(node),{side:2,channels:1,encode:linearByte})
  await run(1);await run(1)
  assert.deepEqual(loads,['t'])
  await run(3);await run(3)
  assert.deepEqual(loads,['t','t'])
  await run(4)
  await baker.image('u')
  assert.deepEqual(loads,['t','t','u','u'])
})

test('the side is that of the largest texture read pixel by pixel, within the limit',async()=>{
  const textures={t:picture([[[0,0,0,255],[9,9,9,255],[0,0,0,255],[9,9,9,255]]]),u:one}
  const nodes={1:sample(),2:sample({Coordinates:w(3)}),3:uv({UTiling:2}),4:sample({},'u')}
  assert.equal(await make(nodes,{textures}).size([w(1)]),4)
  assert.equal(await make(nodes,{textures}).size([w(2),w(4)]),bakeLimits.constantSize)
  const told=new Set()
  assert.equal(await make(nodes,{textures,limits:{size:2}}).size([w(1)],told),2)
  assert.match([...told][0],/above 2 pixels are reduced/)
})
