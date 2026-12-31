// The parameters of synthetic material assets. Names and numbers are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveInstance} from '../../src/metahuman/material.js'
import {readPackage} from '../../src/metahuman/uasset.js'
import {asset,object,color,float,bool,struct,list,nameValue,wire} from './fixture.mjs'

const mount='/Own/Mats/'
const at=name=>mount+name+'.'+name
const entry=name=>'Mats/'+name+'.uasset'
const info=(name,association)=>struct('MaterialParameterInfo',{Name:nameValue(name),
  ...association?{Association:nameValue(association)}:{}})
const value=(name,property,association)=>struct('ParameterValue',
  {ParameterInfo:info(name,association),...property?{ParameterValue:property}:{}})

const instance=(name,parent,props={})=>asset({exports:[{cls:'MaterialInstanceConstant',name,
  props:{Parent:object(at(parent)),...props}}]})
const expression=(kind,name,value,extra={})=>({cls:'MaterialExpression'+kind,name:kind+'_'+name,
  props:{ParameterName:nameValue(name),...value?{DefaultValue:value}:{},...extra}})
const call=(path,n=0)=>({cls:'MaterialExpressionMaterialFunctionCall',name:'Call_'+n,props:{MaterialFunction:object(path)}})
const master=(name,expressions)=>asset({exports:[{cls:'Material',name,props:{}},...expressions]})
const fn=(name,expressions)=>asset({exports:[{cls:'MaterialFunction',name,props:{}},...expressions]})

// A package which has the named assets, each under its entry.
const files=assets=>{
  const entries=new Map(Object.entries(assets).filter(x=>x[1]).map(([name,bytes])=>[at(name),[entry(name),bytes]]))
  const bytes=new Map(entries.values())
  return {locate:path=>entries.get(path)?.[0],open:name=>readPackage(bytes.get(name),{links:true})}
}
const resolve=(name,assets)=>resolveInstance(entry(name),files(assets))

const assets={
  Child:instance('Child','Middle',{
    ScalarParameterValues:list([value('Depth',float(1)),value('Zero'),value('Layered',float(9),'LayerParameter')]),
    StaticParametersRuntime:struct('StaticParameterSet',{StaticSwitchParameters:list([
      struct('StaticSwitchParameter',{Value:bool(true),ParameterInfo:info('Used'),bOverride:bool(true)}),
      struct('StaticSwitchParameter',{Value:bool(true),ParameterInfo:info('Unused')})])})}),
  Middle:instance('Middle','Base',{
    ScalarParameterValues:list([value('depth',float(2)),value('Width',float(3))]),
    VectorParameterValues:list([value('Tint',color(.25,.5,.75))]),
    TextureParameterValues:list([value('Map',object('/Own/Tex/Other.Other'))])}),
  Base:master('Base',[
    expression('ScalarParameter','Depth',float(5)),expression('ScalarParameter','Width',float(5)),
    expression('ScalarParameter','Height',float(5)),expression('ScalarParameter','Zero',float(5)),
    expression('ScalarParameter','Layered',float(5)),expression('ScalarParameter','Unset'),
    expression('StaticSwitchParameter','Used'),expression('StaticSwitchParameter','Unused'),
    expression('TextureSampleParameter2D','Map',null,{Texture:object('/Own/Tex/Default.Default')}),
    call(at('Common'),0),call(at('Common'),1),call(at('Outer'),2),call('/Engine/Functions/Thing.Thing',3)]),
  Common:fn('Common',[expression('VectorParameter','Shade',color(.125,0,0)),expression('ScalarParameter','Twice',float(1))]),
  Outer:fn('Outer',[call(at('Common'),0),expression('ScalarParameter','Twice',float(2)),
    expression('ScalarParameter','Height',float(5))])
}

test('the nearest value up the parents wins, otherwise the default',async()=>{
  const material=await resolve('Child',assets)
  const read=(kind,name)=>material[kind](name)?.value
  assert.equal(read('scalar','Depth'),1)
  assert.equal(read('scalar','WIDTH'),3)
  assert.equal(read('scalar','Height'),5)
  // A value which is not stored is 0, and it still overrides.
  assert.equal(read('scalar','Zero'),0)
  assert.equal(read('scalar','Unset'),0)
  // Layer parameters are not the global ones.
  assert.equal(read('scalar','Layered'),5)
  assert.equal(read('switch','Used'),true)
  assert.equal(read('switch','Unused'),false)
  assert.deepEqual(read('vector','Tint'),{R:.25,G:.5,B:.75,A:1})
  assert.deepEqual(read('vector','Shade'),{R:.125,G:0,B:0,A:1})
  assert.equal(read('texture','Map'),'/Own/Tex/Other.Other')
  assert.equal(material.scalar('Absent'),undefined)
  assert.equal(material.vector('Depth'),undefined)
  // Two different defaults are refused only when asked for.
  assert.throws(()=>material.scalar('Twice'),/two defaults of Twice/)
  assert.equal((await resolve('Base',assets)).texture('Map').value,'/Own/Tex/Default.Default')
})

test('parents and functions are followed into any content folder',async()=>{
  const packages={
    'A/MI.uasset':asset({exports:[{cls:'MaterialInstanceConstant',name:'MI',props:{Parent:object('/Plugin/M.M')}}]}),
    'B/M.uasset':master('M',[call('/Game/Deep/MF.MF')]),
    'C/MF.uasset':fn('MF',[expression('ScalarParameter','Width',float(3))])
  }
  const paths={'/Plugin/M.M':'B/M.uasset','/Game/Deep/MF.MF':'C/MF.uasset'}
  const found=await resolveInstance('A/MI.uasset',{locate:path=>paths[path],
    open:name=>readPackage(packages[name],{links:true})})
  assert.equal(found.scalar('Width').value,3)
})

test('a function which is not in the package gives no defaults',async()=>{
  const material=await resolve('Child',{...assets,Common:undefined})
  assert.equal(material.vector('Shade'),undefined)
  assert.equal(material.scalar('Twice').value,2)
  assert.equal(material.scalar('Depth').value,1)
})

test('a graph with many connections is read',async()=>{
  const inputs=list(Array(3).fill(struct('FunctionExpressionInput',{Input:wire(2)})))
  const calls=Array.from({length:90},(_,i)=>{
    const item=call('/Engine/Functions/Thing.Thing',i)
    return {...item,props:{...item.props,FunctionInputs:inputs}}
  })
  const material=await resolve('Large',{Large:master('Large',[...calls,expression('ScalarParameter','Depth',float(5))])})
  assert.equal(material.scalar('Depth').value,5)
})

test('an instance of a function is skipped',async()=>{
  const skipped=asset({exports:[{cls:'MaterialFunctionInstance',name:'Common',props:{}}]})
  const source=files({...assets,Common:skipped}),opened=[]
  const material=await resolveInstance(entry('Child'),{...source,
    open:name=>(opened.push(name),source.open(name))})
  assert.equal(material.vector('Shade'),undefined)
  assert.equal(material.scalar('Twice').value,2)
  assert.equal(material.scalar('Depth').value,1)
  // It is called three times and opened once.
  assert.equal(opened.filter(name=>name===entry('Common')).length,1)
  const middle=asset({exports:[{cls:'MaterialFunctionInstance',name:'Middle',props:{}}]})
  await assert.rejects(resolve('Child',{...assets,Middle:middle}),/not a material:/)
})

test('a broken chain is refused',async()=>{
  const reject=(changes,reason,name='Child')=>assert.rejects(resolve(name,{...assets,...changes}),reason)
  await reject({Base:undefined},/the parent of Mats\/Middle\.uasset is not in the package/)
  await reject({Child:asset({exports:[{cls:'MaterialInstanceConstant',name:'Child',props:{}}]})},/is not in the package/)
  await reject({Middle:instance('Middle','Child')},/parents form a loop/)
  await reject({Common:fn('Common',[call(at('Outer'))])},/call each other/)
  await reject({Common:master('Common',[])},/not a material function/)
  await reject({Middle:fn('Middle',[])},/not a material:/)
  await reject({Child:asset({exports:[{cls:'Texture2D',name:'Child',props:{}}]})},/no material in/)
  await reject({Child:asset({exports:[{cls:'MaterialInstanceConstant',name:'Child',
    props:{ScalarParameterValues:[['TextProperty'],0,()=>{}]}}]})},/was not read/)
  await reject({Child:assets.Child.subarray(0,200)},/Unsupported or damaged asset/)
  const long=Object.fromEntries(Array.from({length:20},(_,i)=>['L'+i,instance('L'+i,'L'+(i+1))]))
  await reject(long,/more than 16 parents/,'L0')
  const deep=Object.fromEntries(Array.from({length:20},(_,i)=>['F'+i,fn('F'+i,[call(at('F'+(i+1)))])]))
  await reject({...deep,Base:master('Base',[call(at('F0'))])},/nested too deep/)
})
