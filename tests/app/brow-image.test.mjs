import test from 'node:test'
import assert from 'node:assert/strict'
import {browTarget,strandFlow} from '../../src/app/auto-align/brow-image.js'
import {searchBrows} from '../../src/app/auto-align/brow-search.js'
import {traceBrow} from '../../src/app/auto-align/brow-trace.js'

const frame={span:300,image:(u,v)=>[u,v],
  seed:[-1,1].map(dir=>Array.from({length:5},(_,i)=>[240+dir*(45+i*32),90]))}
function photo({color=[62,45,39],extent=166,width=8,slope=0,missing=false,leftCovered=false,fringe=false}={}){
  const data=new Uint8ClampedArray(480*180*4)
  for(let x=0;x<480;x++)for(let y=0;y<180;y++){
    const dx=Math.abs(x-240)
    let rgb=[180,140,119]
    if(!missing&&dx>=42&&dx<=extent&&Math.abs(y-90)<=width){
      const ink=slope===0?0:30*Math.cos((dx+slope*y)*1.3)
      rgb=color.map(c=>c+ink)
    }
    if(fringe&&dx>=86&&dx<=108&&y<127)rgb=x>240?[165,50,22]:[35,26,21]
    if(leftCovered&&x<240&&y<120)rgb=[32,34,36]
    const i=4*(480*y+x)
    data[i]=rgb[0];data[i+1]=rgb[1];data[i+2]=rgb[2];data[i+3]=255
  }
  return {data,width:480,height:180}
}
function crop({data,width:w},{x,y,width,height}){
  const out=new Uint8ClampedArray(width*height*4)
  for(let i=0;i<height;i++){
    const from=((y+i)*w+x)*4
    out.set(data.subarray(from,from+4*width),4*i*width)
  }
  return {width,height,x,y,data:out}
}
function targetOf(reference){
  const t=browTarget(reference,frame,[0,1].map(i=>traceBrow(reference,frame,i)))
  if(t)t.prepare(crop(photo({missing:true}),t.rect))
  return t
}
test('visible profile rejects green, absent, shortened, thinner and reversed strands at identical placement',()=>{
  const reference=photo({slope:1})
  const t=targetOf(reference)
  const loss=image=>t.compare(crop(image,t.rect)).total
  assert.equal(loss(reference),0)
  for(const change of [{color:[30,165,36]},{missing:true},{extent:125},{width:4},{slope:-1}]){
    assert.ok(loss(photo({slope:1,...change}))>1,JSON.stringify(change))
  }
})
test('sign-free structure tensor distinguishes opposing growth slopes regardless of brightness polarity',()=>{
  const field=(s,k)=>strandFlow(Array.from({length:20*20},(_,i)=>128+k*40*Math.sin((i%20+s*Math.floor(i/20))*.63)),Array(20).fill(1),20,20)
  const a=field(1,1),b=field(-1,1),c=field(1,-1)
  assert.ok(a[1]<-.8&&b[1]>.8&&Math.abs(a[1]-c[1])<1e-8)
})
test('the reference mask excludes fringe, occlusion and blank regions',()=>{
  const t=targetOf(photo({fringe:true}))
  for(const side of t.sides){
    assert.ok(side.some(p=>Math.abs(p.u-240)>120))
    assert.ok(!side.some(p=>Math.abs(p.u-240)>89&&Math.abs(p.u-240)<105))
  }
  const half=targetOf(photo({leftCovered:true}))
  assert.equal(half.sides[0].length,0)
  assert.ok(half.sides[1].length>0)
  assert.equal(targetOf(photo({missing:true})),undefined)
})
test('a renderer that cannot distinguish candidates cannot authorize an edit',async()=>{
  const target=targetOf(photo())
  const state={head:{anatomy:{left:{},right:{}}},look:{browColor:'#312118',browDensity:65}}
  const snapshot=structuredClone(state)
  const render=async()=>crop(photo({missing:true}),target.rect)
  const result=await searchBrows(state,{render},target,async()=>{})
  assert.equal(result.info.changed,0)
  assert.equal(result.state,state)
  assert.deepEqual(state,snapshot)
})
test('one-sided recovery leaves the covered side and shared fill, density, length and softness intact',async()=>{
  const target=targetOf(photo({leftCovered:true,extent:166}))
  const state={head:{expression:{blink:.1},anatomy:{left:{hairEnd:-80},right:{hairStart:17}}},
    look:{browColor:'#312118',browDensity:65,browLength:32,browSoftness:16,browFill:84}}
  const snapshot=structuredClone(state)
  const skin=crop(photo({missing:true}),target.rect)
  const good=crop(photo(),target.rect),bad=crop(photo({extent:100}),target.rect)
  const render=async(s,opts)=>opts.hideBrows?skin:(s.head.anatomy.left.hairEnd||0)<-40?bad:good
  const result=await searchBrows(state,{render},target,async()=>{})
  assert.ok(result.info.changed)
  assert.equal(result.info.obscured,'right')
  assert.deepEqual(result.state.head.anatomy.right,snapshot.head.anatomy.right)
  assert.deepEqual(result.state.head.expression,snapshot.head.expression)
  for(const key of ['browDensity','browLength','browSoftness','browFill'])assert.equal(result.state.look[key],state.look[key])
  assert.deepEqual(state,snapshot)
})

test('a dark inherited brow mask can be corrected without reshaping or recoloring either brow',async()=>{
  const target=targetOf(photo())
  const state={head:{anatomy:{left:{hairBend:15},right:{hairBrush:25}}},
    look:{browColor:'#231910',browDensity:100,browLength:22,browSoftness:5,browFill:90}}
  const snapshot=structuredClone(state)
  const skin=crop(photo({missing:true}),target.rect)
  const good=crop(photo(),target.rect),dark=crop(photo({color:[8,5,4]}),target.rect)
  const render=async(s,opts)=>opts.hideBrows?skin:s.look.browFill===0?good:dark
  const result=await searchBrows(state,{render},target,async()=>{})
  assert.deepEqual(result.info.changes,[{key:'browFill',before:90,after:0}])
  assert.deepEqual(result.state,{...state,look:{...state.look,browFill:0}})
  assert.deepEqual(state,snapshot)
})

test('brow search can adjust arch sharpness on the visible side independently',async()=>{
  const target=targetOf(photo({leftCovered:true}))
  const state={head:{anatomy:{left:{},right:{hairBend:-20}}},
    look:{browColor:'#231910',browDensity:65,browLength:32,browSoftness:16}}
  const skin=crop(photo({missing:true}),target.rect)
  const good=crop(photo(),target.rect),bad=crop(photo({width:3}),target.rect)
  const render=async(s,opts)=>opts.hideBrows?skin:s.head.anatomy.left.hairBend>30?good:bad
  const result=await searchBrows(state,{render},target,async()=>{})
  assert.equal(result.info.obscured,'right')
  assert.ok(result.state.head.anatomy.left.hairBend>30)
  assert.equal(result.state.head.anatomy.right.hairBend,-20)
})
