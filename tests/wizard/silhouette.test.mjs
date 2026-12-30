import test from 'node:test'
import assert from 'node:assert/strict'
import {silhouetteMarks} from '../../src/wizard/silhouette.js'
import {registeredFrames} from '../../src/wizard/comparison.js'

function studio(shade){
  const width=240,height=300,data=new Uint8ClampedArray(width*height*4)
  function rect(x,y,w,h,r,g=r,b=r){
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)data.set([r,g,b,255],4*(j*width+i))
  }
  if(shade)for(let j=0;j<height;j++)rect(0,j,width,1,shade+j*.05)
  return {width,height,data,rect}
}

test('unequal framing, lighting, asymmetric sleeves and ground shadows preserve matched stature',()=>{
  const a=studio(230),b=studio(85)
  a.rect(16,277,170,12,206)
  a.rect(35,278,140,5,130)
  a.rect(80,20,40,258,127,84,69)
  a.rect(50,80,110,14,58)
  a.rect(220,5,10,10,0)
  b.rect(120,64,48,95,175,85,75)
  b.rect(120,159,48,85,40)
  const marks=[silhouetteMarks(a,false),silhouetteMarks(b,false)]
  assert.deepEqual(marks,[[100/240,20/300,278/300],[144/240,64/300,244/300]])
  const [ref,fit]=registeredFrames([a,b],marks,760,1290)
  const projected=([x,y,w,h],cx,top,feet)=>[x+w*cx/240,y+h*top/300,y+h*feet/300].map(Math.round)
  assert.deepEqual(projected(ref,100,20,278),projected(fit,144,64,244))
  assert.ok(fit[2]*48>ref[2]*40)
})

test('portrait ignores neck and shoulders even on transparent input',()=>{
  const a=studio()
  a.rect(45,25,128,175,155)
  a.rect(80,200,55,75,155)
  a.rect(0,265,240,35,145)
  assert.deepEqual(silhouetteMarks(a,true),[109/240,25/300,200/300])
})

test('long hair over the neck ends at the shoulders of a T, while cropped hair is refused',()=>{
  // A low crown and a high crown place the shoulders on either side of 45%.
  for(const [crown,shoulder] of [[30,190],[45,160]]){
    const a=studio(235)
    a.rect(60,crown,120,shoulder-crown,30)
    a.rect(0,shoulder,240,55,85)
    a.rect(50,shoulder+55,140,300-shoulder-55,85)
    const [center,top,end]=silhouetteMarks(a,true)
    assert.deepEqual([center,top],[.5,crown/300])
    assert.ok(end*300<=shoulder&&end*300>=shoulder-15)
  }
  const cropped=studio(235)
  for(let y=30;y<230;y++){
    const half=Math.min(120,60+Math.floor((y-30)*.5))
    cropped.rect(120-half,y,2*half,1,30)
  }
  cropped.rect(80,230,80,70,150)
  assert.throws(()=>silhouetteMarks(cropped,true),/side edge/)
})

test('ambiguous and clipped subjects fail registration',()=>{
  const a=studio(220)
  assert.throws(()=>silhouetteMarks(a,false),/No clear/)
  a.rect(40,15,42,285,40)
  assert.throws(()=>silhouetteMarks(a,false),/bottom/)
  a.rect(140,15,42,250,40)
  assert.throws(()=>silhouetteMarks(a,false),/Multiple/)
})

test('neutral trousers retain the same baseline across shades on middle gray',()=>{
  for(const shade of [80,95]){
    const a=studio()
    a.rect(0,0,240,300,128)
    a.rect(100,30,40,140,185)
    a.rect(20,90,200,15,185)
    a.rect(100,170,16,100,shade)
    a.rect(124,170,16,100,shade)
    assert.deepEqual(silhouetteMarks(a,false),[.5,.1,.9])
  }
})

test('full body approval requires sustained bilateral reach in front and excludes a swapped profile',()=>{
  const a=studio(225)
  a.rect(95,25,50,240,65)
  const view=angle=>silhouetteMarks(a,false,undefined,angle)
  assert.throws(()=>view('front'),/T-pose/)
  assert.deepEqual(view('side'),[.5,25/300,265/300])
  a.rect(15,80,100,10,65)
  assert.throws(()=>view('front'),/T-pose/)
  a.rect(125,80,100,10,65)
  assert.deepEqual(view('front'),[.5,25/300,265/300])
  assert.throws(()=>view('side'),/profile/)
})
