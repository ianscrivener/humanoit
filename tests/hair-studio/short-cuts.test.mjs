import {test} from 'node:test'
import assert from 'node:assert/strict'
import {stateFor} from '../../src/app/runtime.js'
import {run} from '../../src/automation/groom.js'
import {preset,settings,stride,style,children} from '../../src/hair-studio/curves.js'
import {shortCuts} from '../../src/hair-studio/short-cuts.js'

test('the assistant lists and applies all short presets with no hair package or research restriction',async()=>{
  const ctx={
    s:stateFor('evan','epic'),stage:{figure:{studio:{root:{visible:true}}}},
    task:(_,fn)=>fn(),snapshot:()=>structuredClone(ctx.s),replace:next=>ctx.s=next
  }
  const options={signal:new AbortController().signal,guard(){},progress(){}}
  for(const [cut,name] of Object.entries(shortCuts)){
    const id='preset:'+cut
    const {styles,current}=await run(ctx,'humanoit_list_hairstyles',{},options)
    assert.deepEqual(styles.find(x=>x.id===id),{id,name,source:'preset'})
    const result=await run(ctx,'humanoit_apply_hairstyle',{id,expected:current.revision},options)
    assert.equal(result.cut,cut)
    assert.equal(result.researchOnly,false)
    assert.equal(ctx.s.attachments.groom,undefined)
  }
})

test('a short strand translates with its own follicle through the tip',()=>{
  const base=preset('buzz'),s=settings('buzz')
  const roots=base.src.filter((_,i)=>i%stride<3)
  base.fiberRoots=base.fibers.filter((_,i)=>i%stride<3)
  const before=children(base,style(base,s,roots),s,100)
  const shift=a=>a.forEach((v,i)=>{if(i%3===0)a[i]=v+.022})
  shift(roots)
  shift(base.fiberRoots)
  const after=children(base,style(base,s,roots),s,100)
  for(let i=0;i<after.out.length;i+=3)assert.ok(Math.abs(after.out[i]-before.out[i]-.022)<1e-6)
})
