import assert from 'node:assert/strict'
import test from 'node:test'
import {inflateSync} from 'node:zlib'
import {align} from '../../scripts/fit/facial-hair/beard/alignment.mjs'
import {combine,fitBeard} from '../../scripts/fit/facial-hair/beard/density.mjs'
import {hairProbe,contrast} from '../../scripts/fit/facial-hair/beard/evidence.mjs'
import {png} from '../../scripts/fit/facial-hair/beard/images.mjs'
import {checkProfile} from '../../scripts/fit/facial-hair/beard/profile.mjs'
import {verifyBundlePair,verifyLengths} from '../../scripts/fit/facial-hair/beard/length-check.mjs'
import {encodeLengths} from '../../src/portrait/strand-lengths.js'

// Analytic ellipses only. The generator can tag hair, blank shaded skin,
// the lip itself and a crease. Only short strands should survive the vote.
const width=380,height=420
function pair({scale=1,shift=0,strokes=true,texture=true}={}){
  function draw(marked){
    const ratio=marked?scale:1,w=width*ratio,h=height*ratio
    const points=Array.from({length:468},()=>[190*ratio,200*ratio])
    const set=(i,x,y)=>points[i]=[x*ratio,y*ratio]
    for(const [i,x,y] of [[33,98,110],[133,152,110],[362,228,110],[263,282,110],[6,190,137],
      [49,152,180],[279,228,180],[98,156,202],[97,172,205],[2,190,207],[326,208,205],[327,224,202],
      [1,190,191],[4,190,177],[13,190,269],[14,190,272],[175,190,355]])set(i,x,y)
    const jaw=[234,93,132,58,172,136,150,149,176,148,152,377,400,378,379,365,397,288,361,323,454]
    jaw.forEach((id,i)=>set(id,190-155*Math.cos(i*Math.PI/20),154+210*Math.sin(i*Math.PI/20)))
    const mouth=[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
    mouth.forEach((id,i)=>set(id,190-63*Math.cos(i*Math.PI/10),270-15*Math.sin(i*Math.PI/10)))
    const data=new Uint8ClampedArray(4*w*h)
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const x=Math.floor((i+.5)/ratio),y=Math.floor((j+.5)/ratio)
      const hair=(x,y)=>x%4===0&&y%9<6&&(
        (x>=130&&x<174&&y>=222&&y<244)||
        (x>=205&&x<242&&y>=222&&y<244&&x%8===0)||
        (x>=177&&x<204&&y>=298&&y<314)||
        (x>=135&&x<252&&y>=333&&y<360))
      const lip=Math.abs(y-270)<5&&Math.abs(x-190)<38
      const crease=x===104&&y>201&&y<280
      const shade=x>75&&x<104&&y>231&&y<240
      const bump=20*Math.sin(x/28)+12*Math.cos(y/22)
      const base=160+bump-50*Math.exp(-(((x-90)/17)**2))
      const gray=lip?72:texture&&hair(x,y)||crease?base*.4:base
      const tag=marked&&strokes&&(hair(x,y-shift)||lip||shade)
      data.set(tag?[235,44,44,255]:[gray,gray,gray,255],4*(j*w+i))
    }
    return {width:w,height:h,data,points}
  }
  return [draw(false),draw(true)]
}
function at(map,x,y){return map[y*width+x]}
function patch(map,x,y){
  let sum=0
  for(let j=y-5;j<=y+5;j++)for(let i=x-7;i<=x+7;i++)sum+=at(map,i,j)
  return sum/165
}

test('a scaled semantic guide needs visible source strands and preserves asymmetric clearings',()=>{
  const [source,guide]=pair({scale:1.5})
  const {density,confidence,veto,report}=fitBeard(source,guide)
  assert.equal(density.length,width*height)
  assert.ok(report.registration.medianPx<1e-5)
  assert.ok(report.registration.correlation>.95)
  assert.ok(patch(density,146,233)>patch(density,220,233))
  assert.ok(patch(density,220,233)>30)
  assert.equal(at(density,190,233),0)
  assert.ok(at(confidence,190,233)>225)
  assert.equal(at(density,190,270),0)
  assert.equal(report.coverage.markedLipPixels,0)
  assert.ok(report.coverage.lipPixels>100)
  assert.equal(at(density,90,235),0)
  assert.ok(at(veto,90,235)>10)
  assert.equal(at(density,104,255),0)
  assert.ok(patch(density,188,306)>100)
  assert.ok(patch(density,180,343)>100)
  assert.equal(at(confidence,2,2),0)
  for(let k=0;k<density.length;k++)if(density[k]>8)assert.ok(veto[k]>5)
})
test('a tinted lip, smooth shade or shifted marks cannot supply beard evidence',()=>{
  for(const options of [{texture:false},{strokes:false},{shift:48}])
    assert.throws(()=>fitBeard(...pair(options)),/overlay|coverage|beard marks|hair texture|hair signal/)
  assert.equal(combine(0,.8),0);assert.equal(combine(.8,0),0)
})
test('reserve landmarks to reject drift or a reflected annotation',()=>{
  const [a,b]=pair()
  for(const id of [145,374,159,386])b.points[id][1]+=45
  assert.throws(()=>align(a,b),/alignment/)
  const [,c]=pair()
  c.points=c.points.map(([x,y])=>[width-x,y])
  assert.throws(()=>align(a,c),/front face/)
  assert.throws(()=>checkProfile(a,a,{}),/left profile/)
  a.data[4*(233*width+146)+3]=0
  assert.throws(()=>align(a,b),/opaque/)
  assert.throws(()=>checkProfile(a,a,{}),/opaque/)
})
test('thin dark and light strokes survive in shadow while a step edge does not',()=>{
  function response(tone,kind){
    const gray=Float32Array.from({length:80*80},(_,i)=>{
      const x=i%80-40,y=Math.floor(i/80)-40
      if(kind==='edge')return x<0?tone:tone*.3
      if(kind==='smooth')return tone*(1-.4*Math.exp(-x*x/90))
      return x===0&&Math.abs(y)<4?tone*(kind==='dark'?.55:1.28):tone
    })
    return hairProbe(contrast(gray),80,210)(40,40)
  }
  for(const v of [44,170]){
    assert.ok(response(v,'dark')>30)
    assert.ok(response(v,'light')>16)
    assert.equal(response(v,'edge'),0)
    assert.ok(response(v,'smooth')<5)
  }
})
test('the linear PNG retains full-frame top-left gray bytes, including zeroes',()=>{
  const image=png(3,2,new Uint8Array([30,0,200,255,1,0]))
  assert.equal(image.readUInt32BE(16),3)
  assert.equal(image.readUInt32BE(20),2)
  assert.equal(image[25],0)
  assert.deepEqual([...inflateSync(image.subarray(41,41+image.readUInt32BE(33)))],[0,30,0,200,0,255,1,0])
  assert.throws(()=>png(3,2,new Uint8Array(3)),/Invalid pixel/)
})

test('the arc audit distinguishes density, confidence, visibility, and changed root IDs',()=>{
  const field={width:2,height:2,density:[255,0,0,255],confidence:[255,0,255,255]}
  const thick={id:8,active:true,previousActive:true,position:[0,0],frontVisible:true,sample:1,
    confidence:1,observedConfidence:1,previousLengthMm:2,lengthMm:3.6}
  // Half the interpolation footprint is unknown. The quantity stays at one
  // and the observed confidence carries the separate grazing attenuation.
  const sparse={...thick,id:11,position:[.5,0],confidence:.5,observedConfidence:.25,lengthMm:2.4}
  const hidden={...thick,id:15,frontVisible:false,confidence:0,observedConfidence:0,lengthMm:2,sample:null}
  const cap={...thick,id:21,previousLengthMm:45,lengthMm:60}
  const audit=rows=>verifyLengths(rows,field,{layer:'beard'})
  const result=audit([thick,sparse,hidden,cap])
  assert.equal(result.pass,true)
  assert.equal(result.unsupported,1)
  assert.equal(result.longer,3)
  assert.equal(audit([{...sparse,lengthMm:3.6}]).pass,false)
  assert.equal(audit([{...hidden,lengthMm:0}]).unsupportedChanged,1)
  assert.equal(audit([{...thick,active:false}]).changed,1)
  assert.throws(()=>audit([{...sparse,sample:0}]),/Projected density/)
  assert.throws(()=>audit([thick,thick]),/identity/)
  const encoded=packed=>verifyLengths([thick,hidden],field,{layer:'beard',packed:new Map(packed)})
  assert.equal(encoded([[8,1.8]]).pass,true)
  assert.equal(encoded([[8,1.8],[15,1.5]]).packedErrors,1)
  assert.equal(encoded([[8,1.8],[33,1.5]]).packedErrors,1)
  assert.equal(encoded([[8,1.2]]).packedErrors,1)
})

test('the length-only pass preserves all other source fields and asset bytes',()=>{
  const before={doc:{look:{faceGroomPhoto:{beardSites:'original'}}},assets:{image:'digest'}}
  const after=structuredClone(before)
  const field=encodeLengths('beard',[[8,1.8]])
  after.doc.look.faceGroomPhoto.lengths={beard:field}
  const check=()=>verifyBundlePair(before,after,['beard','brow'])
  assert.ok(Math.abs(check().beard.get(8)-1.8)<.00002)
  after.doc.look.faceGroomPhoto.lengths.mustache=field
  assert.throws(check,/Unexpected layer/)
  delete after.doc.look.faceGroomPhoto.lengths.mustache
  after.doc.look.faceGroomPhoto.beardSites='different'
  assert.throws(check,/other than strand lengths/)
  after.doc.look.faceGroomPhoto.beardSites='original'
  after.assets.image='other digest'
  assert.throws(check,/other than strand lengths/)
})
