import assert from 'node:assert/strict'
import test from 'node:test'
import {Color} from 'three'
import {band,delta,estimate,ratios,tint} from '../../scripts/fit/lip-color/chroma.mjs'
import {findSeal} from '../../scripts/fit/lip-color/seam.mjs'

test('lip chroma ratios ignore a pure exposure change in linear light',()=>{
  const v=[.25,.11,.09]
  const encode=(a,x)=>a.map(z=>Math.round(255*(1.055*(x*z)**(1/2.4)-.055)))
  assert.ok(Math.hypot(...delta(ratios(encode(v,1),0),ratios(encode(v,.41),0)))<.03)
  const color='#874d46',y=value=>{
    const {r,g,b}=new Color(value)
    return .2126*r+.7152*g+.0722*b
  }
  const c=tint(color,[.16,-.04])
  assert.notEqual(color,c)
  assert.ok(Math.abs(y(color)-y(c))<.0015)
  assert.throws(()=>tint(color,[Infinity,0]),/Invalid/)
})

test('lip response needs two independent controls and enough unaffected locations',()=>{
  const row={red:[.6,.1],blue:[.1,.7],goal:[.11,-.05]}
  const good=Array(140).fill(row)
  const change=estimate([...good,...Array(4).fill({...row,goal:[-1,1]})])
  assert.ok(Math.hypot(...delta(change,[.2,-.1]))<.01)
  assert.equal(estimate(good.slice(0,23)),null)
  assert.equal(estimate(good.map(p=>({...p,red:p.blue}))),null)
  assert.ok(Math.hypot(...estimate(good.map(p=>({...p,goal:[1,0]}))))<=.320001)
})

test('upper and lower bands exclude the wet line, outside skin and inner mouth',()=>{
  const hit={rim:2.5,band:.55,exterior:.92,facing:.81,x:12,region:'Lips'}
  assert.equal(band(hit),0)
  assert.equal(band({...hit,band:-.55}),1)
  for(const change of [{region:null},{rim:0},{band:.03},{exterior:.23},{x:-25},{facing:.05},{region:'Lip seam'}])
    assert.equal(band({...hit,...change}),-1)
})

test('the independent seam test rejects a plain gradient and ignores light variation',()=>{
  const w=29,h=42
  function profile(y0,scale=1){
    const px=new Uint8Array(w*h*4)
    for(let i=0;i<w*h;i++){
      const y=Math.floor(i/w),v=scale*(130-y-50*Math.exp(-.55*(y-y0)**2))
      px.set([v,v,v,255],i*4)
    }
    return px
  }
  const find=p=>findSeal(p,w,h,13,9,31,.4)
  assert.equal(find(profile(0)),null)
  assert.equal(find(profile(17)),17)
  assert.equal(find(profile(21,.7)),21)
})
