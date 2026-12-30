import assert from 'node:assert/strict'
import test from 'node:test'
import {unzipSync} from 'fflate'
import {authorArchive} from '../../scripts/fit/author-hair.mjs'
import {authorHair} from '../../src/hair-studio/author.js'
import {readStyle} from '../../src/hair-studio/bake.js'
import {guides,stride,children,style} from '../../src/hair-studio/curves.js'
import {decodeAsset,encodeAsset} from '../../src/hair-studio/import.js'
import {scalpOrigin} from '../../src/hair-studio/scalp-field.js'

const left={name:'Left',mirror:'Right',points:[[-9,106,21],[-54,114,30],[-95,13,55],[-90,-119,80]],width:14,pin:.6,tint:.3,rootLength:12}
const back={name:'Back',points:[[0,71,-75],[0,65,-118],[0,-177,-127]],weight:4}
const recipe={version:1,name:'Synthetic',color:'#513832',locks:[left,back]}

test('lock recipe is replayable with editable groups, rooted strands, stable ownership and no research terms',()=>{
  const bytes=authorArchive(recipe),loaded=readStyle(bytes)
  assert.equal(loaded.color,recipe.color)
  assert.equal(unzipSync(bytes)['TERMS.txt'],undefined)
  assert.equal(loaded.groom.source,'authored')
  const {data,groom}=authorHair(recipe)
  assert.deepEqual(loaded.groom,groom)
  assert.deepEqual(loaded.asset,new Uint8Array(encodeAsset(data)))
  assert.deepEqual(groom.lockGroups.map(g=>g.name),['Left','Right','Back'])
  assert.deepEqual(groom.edits.map(e=>e.op),['Tint','Pin'])
  assert.equal(groom.rootOffsets[0],12)
  assert.equal(groom.rootOffsets.at(-1),0)
  const base=decodeAsset(loaded.asset)
  const {links,follicleIds,guideLockId,renderLockId,src,fibers}=base
  assert.equal(new Set(follicleIds).size,20000)
  const reps=new Set()
  for(let i=0;i<links.length;i++){
    const id=links[i],k=i*stride
    assert.equal(guideLockId[id],renderLockId[i])
    const r=Math.hypot((fibers[k]-scalpOrigin[0])/.084,(fibers[k+1]-scalpOrigin[1])/.111,(fibers[k+2]-scalpOrigin[2])/.105)
    assert.ok(Math.abs(r-1)<1e-5)
    if(src[id*stride]===fibers[k]&&src.subarray(id*stride,id*stride+stride).every((v,j)=>v===fibers[k+j]))reps.add(id)
  }
  assert.equal(reps.size,guides)
  const [a,b]=groom.lockGroups
  assert.ok(a.guides.every(i=>src[i*stride+stride-3]<0))
  assert.ok(b.guides.every(i=>src[i*stride+stride-3]>0))
  const roots=src.filter((_,i)=>i%stride<3)
  const styled=style(base,groom,roots)
  assert.deepEqual(styled.out,src)
  assert.deepEqual(children(base,styled,groom).out,fibers)
})

test('seed changes strand offsets without losing lock assignment',()=>{
  const a=authorHair(recipe),b=authorHair({...recipe,seed:90})
  assert.deepEqual(a.groom.lockGroups,b.groom.lockGroups)
  assert.notEqual(a.data.fibers[1],b.data.fibers[1])
})

test('reject invalid recipes before producing an archive',()=>{
  for(const change of [{version:2},{name:''},{locks:[]},{seed:2.5},{color:'blue'},{id:'catalog'},
    {locks:[left,left]},{locks:[{...left,mirror:'left'}]},{locks:Array(129).fill(left)}]){
    assert.throws(()=>authorHair({...recipe,...change}),/Lock recipe/)
  }
  for(const change of [{width:0},{depth:-2},{pin:1.1},{stagger:41},{weight:NaN},{points:[[0,0,0],[4,8,1]]},
    {points:[[5,80,5],[5,80,5]]},{points:[[0,80,20],[2,NaN,90]]},{points:[[1,80,2],[3,4]]}]){
    assert.throws(()=>authorHair({...recipe,locks:[{...left,...change}]}),/Lock recipe/)
  }
})
