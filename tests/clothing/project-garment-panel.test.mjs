import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {addGarment,createWardrobe} from '../../src/clothing/wardrobe.js'
import {templateOptions} from './project-geometry-fixture.mjs'

test('the whole surface garment exposes Fit and a working Studio base selector',async t=>{
  const hooks=registerHooks({load(url,ctx,next){
    return url.endsWith('.css')?{shortCircuit:true,format:'module',source:''}:next(url,ctx)
  }})
  t.after(()=>hooks.deregister())
  const {clothingPanel}=await import('../../src/clothing/panel.js')
  class Element{
    children=[];dataset={};attrs={};style={}
    classList={add(){},toggle(){}}
    addEventListener(){}
    append(...nodes){this.children.push(...nodes)}
    appendChild(node){this.append(node)}
    add(option){this.append(option)}
    setAttribute(key,value){this.attrs[key]=value}
    getAttribute(key){return this.attrs[key]}
    get textContent(){return this.children.map(c=>c.textContent??c).join('')}
    find(label){
      if(this.attrs['aria-label']===label)return this
      return this.children.map(c=>c.find?.(label)).find(Boolean)
    }
  }
  const el=()=>new Element()
  globalThis.document={createElement:el,createElementNS:el}
  globalThis.Option=class{constructor(label,value){this.textContent=label;this.value=value}}
  t.after(()=>{delete globalThis.document;delete globalThis.Option})
  const wardrobe=createWardrobe()
  const item=addGarment(wardrobe,'projectGarment',templateOptions('projectGarment'))
  const ctx={s:{wardrobe,look:{shade:'studio'}},open:new Map(),clothing:{section:'Fit'},watch(){},
    edit(fn,phase,options){
      assert.equal(phase,'commit')
      assert.equal(options.panel,true)
      fn(ctx.s)
    }}
  const panel=clothingPanel(ctx,null)
  const tabs=panel.find('Garment properties')
  assert.ok(tabs)
  assert.equal(tabs.children.find(b=>b.dataset.id==='Fit').getAttribute('aria-pressed'),'true')
  assert.match(panel.textContent,/follows the fitted body surface/)
  const base=panel.find('Replace Studio base')
  assert.equal(base.value,'none')
  base.value='both'
  base.onchange()
  assert.equal(item.baseCoverage,'both')
  assert.equal(clothingPanel(ctx,null).find('Replace Studio base').value,'both')
  // A garment with its own skin does not follow the body surface.
  const zeros=Buffer.alloc(2*item.geometry.parts[0].positions.length/3).toString('base64')
  item.geometry={...item.geometry,version:3,skin:{version:1,joints:['pelvis'],bindJoints:[0,1,0],influences:1,
    indices:zeros,weights:zeros}}
  const skinned=clothingPanel(ctx,null)
  assert.match(skinned.textContent,/moves by its own bone weights/)
  assert.doesNotMatch(skinned.textContent,/follows the fitted body surface/)
})
