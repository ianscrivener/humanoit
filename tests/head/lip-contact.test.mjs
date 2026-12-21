import test from 'node:test'
import assert from 'node:assert/strict'
import {Matrix4} from 'three'
import {lipSeam} from '../../src/lips/seam.js'
import {lipContact} from '../../src/head/lip-contact.js'
import {dentalEnvelope} from '../../src/head/dental-envelope.js'

// Two synthetic ribbons share only their corners. Leave a disconnected
// vertex next to the seam to catch radius-only contact propagation.
function ribbons(){
  const mirror=new Uint16Array(13000),anchor=new Float64Array(3*mirror.length)
  const faces=[],rolls=[]
  let next=1
  for(const [k,path] of lipSeam.entries()){
    const row=[],sign=k?-1:1
    for(const [j,id] of path.entries()){
      mirror[id]||=j?next++:id
      const x=.002*j,y=1.536+(j===path.length-1?0:sign*.0002)
      for(const side of j?[1,-1]:[1]){
        const v=side===1?id:mirror[id],r=next++
        anchor.set([side*x,y,.123],3*v)
        anchor.set([side*x,y+.005*sign,.126],3*r)
        if(j){
          const last=row.find(q=>q.j===j-1&&(j===1||q.side===side))
          faces.push(last.v,last.r,v,v,r,last.r)
        }
        row.push({v,r,side,j})
      }
    }
    rolls.push(row)
  }
  anchor.set([0,1.536,.123],0)
  const correct=(p,action,head)=>lipContact(anchor,mirror,p,action,head,faces)
  return {anchor,rolls,correct}
}
const gap=p=>p[3*lipSeam[0][0]+1]-p[3*lipSeam[1][0]+1]
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' vs '+b)
test('seal tracks actual aperture, keeps each side connected and limits extreme reach',()=>{
  const {anchor,rolls,correct}=ribbons()
  const p=anchor.slice()
  for(const {v,r} of rolls[1]){p[3*v+1]-=.006;p[3*r+1]-=.006}
  const half=correct(p.slice(),{seal:.5}),full=correct(p.slice(),{seal:1})
  close(gap(half),gap(p)*.5)
  // At full closure allow a fraction of a millimetre of pressure
  // between cutlines. Do not pull the shared corner off its anchor.
  assert.ok(gap(full)<0&&gap(full)>-.0003)
  const wing=full[3*lipSeam[0][10]+1]-full[3*lipSeam[1][10]+1]
  assert.ok(wing<gap(full)&&wing>-.0006)
  const join=3*lipSeam[0].at(-1)
  close(full[join+1],p[join+1])
  assert.ok(full[3*rolls[0][0].r+1]<p[3*rolls[0][0].r+1])
  assert.ok(full[3*rolls[1][0].r+1]>p[3*rolls[1][0].r+1])
  assert.deepEqual(full.slice(0,3),p.slice(0,3))
  assert.deepEqual(correct(p.slice(),{}),p)
  assert.deepEqual(correct(p.slice(),{seal:.5}),half)
  p[3*lipSeam[1][0]+1]-=.020
  close(gap(correct(p.slice(),{seal:1})),gap(p)-.010)
  const open=correct(p.slice(),{seal:1,purse:1,smileR:1,jawOpen:1})
  assert.ok(open.every(Number.isFinite))
  assert.ok(gap(open)>gap(p)-.003)
})

test('one-sided traction flattens the matching roll, pressure restores projection without changing the aperture',()=>{
  const {anchor,rolls,correct}=ribbons()
  const [l,r]=rolls[0].filter(({j})=>j===6).map(({r})=>3*r+2)
  const smile=correct(anchor.slice(),{smileL:1})
  assert.ok(smile[l]<anchor[l])
  close(smile[r],anchor[r])
  const purse=correct(anchor.slice(),{purse:1})
  assert.ok(purse[l]>anchor[l]&&purse[r]>anchor[r])
  close(gap(purse),gap(anchor))
  assert.deepEqual(correct(anchor.slice(),{seal:NaN,jawOpen:NaN}),anchor)
})

test('crown support resolves a local crossing in motion without altering neutral or moving the jaw',()=>{
  const {anchor,correct}=ribbons()
  const teeth=new Float64Array(18)
  const jaws=[1.55,1.526].map((y,k)=>{
    teeth.set([-.024,y,.079,.024,y,.079,0,y,.111],k*9)
    return {ids:[k*3,k*3+1,k*3+2],width:.048,depth:.032,inverse:new Matrix4().makeTranslation(0,-y,-.111).elements}
  })
  const head={teeth,layout:{jaws},dentition:{}},base=teeth.slice()
  const p=anchor.slice(),i=3*lipSeam[0][2]
  p[i+1]=1.54
  const enamel=dentalEnvelope(head)(p[i],p[i+1])
  assert.ok(Number.isFinite(enamel))
  const scratch={},front=dentalEnvelope(head,scratch),cells=scratch.cells
  for(let x=-.027;x<.027;x+=.0013)for(let y=1.522;y<1.554;y+=.0011){
    const depth=front(x,y)
    for(const minimum of [.096,.108,.115,.12])assert.equal(front(x,y,minimum),depth>minimum?depth:-Infinity)
  }
  dentalEnvelope(head,scratch)
  assert.equal(scratch.cells,cells)
  p[i+2]=enamel-.001
  assert.deepEqual(correct(p.slice(),{},head),p)
  const supported=correct(p.slice(),{jawOpen:.3},head)
  assert.ok(supported[i+2]>enamel)
  assert.deepEqual(teeth,base)
  assert.deepEqual(correct(p.slice(),{jawOpen:.3},{}),p)
})

test('full seal retains the depth difference of a projecting upper lip',()=>{
  const {anchor,correct}=ribbons()
  const p=anchor.slice()
  const a=3*lipSeam[0][0],b=3*lipSeam[1][0]
  p[a+2]+=.003
  const sealed=correct(p.slice(),{jawOpen:.15,seal:1,smileL:.83,smileR:.83})
  assert.ok(gap(sealed)<0)
  assert.ok(sealed[a+2]-sealed[b+2]>.0025)
  assert.ok(sealed[a+2]-sealed[b+2]<.003)
})

test('a sampled bilateral closing action seals a residual gap without overriding one-sided articulation',async()=>{
  const {facialActions}=await import('../../src/head/performance.js')
  const {faceCSV}=await import('../../src/motion/sequences.js')
  const names=['jawOpen','mouthLipsTogetherUL','mouthLipsTogetherDL','mouthLipsTogetherUR','mouthLipsTogetherDR']
  const csv='time,'+names.join(',')+'\n0,.18,0,0,0,0\n.1,.18,1,1,0,0\n.2,.18,1,1,1,1\n.3,.18,0,0,0,0'
  const sample=faceCSV(csv,names).clip.sampler()
  const {anchor,correct}=ribbons()
  const evaluate=t=>{
    const raw=sample(t).raw
    const action=facialActions(names,raw)
    assert.equal(action.seal,0)
    return gap(correct(anchor.slice(),action))
  }
  assert.equal(evaluate(.1),gap(anchor))
  assert.ok(evaluate(.2)<0)
  assert.equal(evaluate(.3),gap(anchor))
  assert.equal(facialActions(names,sample(.2).raw,.4).seal,.4)
})
