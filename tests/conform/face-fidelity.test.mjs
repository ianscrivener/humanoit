import test from 'node:test'
import assert from 'node:assert/strict'
import {HEAD,LEFT,RIGHT,LIDS,JOINTS} from '../../src/head/archive.js'
import {neckBlend} from '../../src/head/neck.js'
import {applyPartOffsets,checkPartOffsets} from '../../src/head/part-offsets.js'
import {alignParts} from '../../src/conform/alignment.js'
import {replaceOptionalParts,fittedSettings} from '../../src/conform/face-settings.js'
import {scanDistance} from '../../src/conform/scan-error.js'

const field=Float32Array.from({length:3*(JOINTS+LIDS)},(_,i)=>Math.sin(i*.29))
const model={neutral(settings){
  const d=applyPartOffsets(field,settings.partOffsets)
  const part=(a,b)=>d.slice(3*(JOINTS+a),3*(JOINTS+b))
  return {joints:d.slice(0,JOINTS*3),head:part(0,HEAD),teeth:part(HEAD,LEFT),eyeLeft:part(LEFT,RIGHT),eyeRight:part(RIGHT,LIDS)}
}}
const original={preset:'synthetic',precision:{points:{7:[1,2,3,4]}},hfVariant:3,hfStrength:.42,
  values:{jawWidth:10},templateFit:[[2]],expression:{smile:.71},rawExpression:{blink:.22},neckFit:{width:2},neckInfluence:.3}
const exact={alignLoose:true,translation:false}
test('a loose part retains the live identity and replaces only its previous offsets',async()=>{
  const old=structuredClone(original)
  const base=model.neutral(old),eye=base.eyeLeft.slice(),teeth=base.teeth.slice()
  eye[20]+=.5
  teeth[0]-=.125
  const first=await replaceOptionalParts(model,old,{eyeLeft:eye},exact)
  const second=await replaceOptionalParts(model,first.head,{teeth},exact)
  const saved=JSON.parse(JSON.stringify(second.head))
  checkPartOffsets(saved.partOffsets)
  assert.deepEqual(model.neutral(saved),{...base,eyeLeft:eye,teeth})
  assert.deepEqual(await replaceOptionalParts(model,saved,{teeth},exact),second)
  const reset=await replaceOptionalParts(model,saved,{eyeLeft:base.eyeLeft},exact)
  assert.deepEqual(model.neutral(reset.head),{...base,teeth})
  assert.deepEqual(old,original)
  assert.deepEqual({...saved,partOffsets:undefined},{...old,partOffsets:undefined})
  await assert.rejects(replaceOptionalParts(model,saved,{eyeLeft:eye.slice(3)},exact),/Invalid/)
  await assert.rejects(replaceOptionalParts(model,saved,{teeth:teeth.map(()=>100)},exact),/alignment/)
  assert.deepEqual(saved,second.head)
})
test('reject malformed offsets, unsupported slots and nonfinite payloads',()=>{
  checkPartOffsets(undefined)
  for(const corrupt of [null,[],{head:''},{eyeRight:'BAD'},{teeth:'/'.repeat(16*(LEFT-HEAD))}]){
    assert.throws(()=>checkPartOffsets(corrupt))
  }
  assert.equal(applyPartOffsets(field),field)
})
test('one template alignment carries optional eyes and teeth, with independent scale and rotation switches',async()=>{
  const original={head:Float32Array.of(0,0,0, 2,0,0, 0,3,0, 0,0,4),teeth:Float32Array.of(1,1,0,1,2,1,2,1,2),eyeRight:Float32Array.of(2,2,1)}
  const input=Object.fromEntries(Object.entries(original).map(([k,p])=>[k,p.map((x,i)=>i%3===0?7-p[i+1]*2:i%3===1?9+p[i-1]*2:x*2-1)]))
  const result=await alignParts(input,original)
  assert.deepEqual(Object.keys(result.transforms),['head'])
  for(const k in original)assert.ok(result.parts[k].every((x,i)=>Math.abs(x-original[k][i])<1e-5))
  const exact=await alignParts(input,original,{translation:false})
  assert.deepEqual(exact.parts,input)
  const locked=await alignParts({teeth:input.teeth},original,{alignLoose:true,scale:false,rotation:false})
  assert.equal(locked.transforms.teeth.scale,1)
  assert.equal(locked.transforms.teeth.matrix[0],1)
})
test('measured heads start with full fit correction and no added relief, neck choice is reversible',()=>{
  const face=fittedSettings(original,{preset:'head'},0)
  assert.equal(face.detailScale,1)
  assert.equal(face.hfVariant,0)
  assert.equal(face.hfStrength,.42)
  assert.deepEqual(face.expression,original.expression)
  assert.deepEqual(face.rawExpression,original.rawExpression)
  assert.deepEqual(face.neckFit,original.neckFit)
  assert.equal(face.neckInfluence,0)
  assert.equal(fittedSettings(original,{}).neckInfluence,.3)
  assert.throws(()=>fittedSettings(original,{},2))
  const anchor=new Float32Array(3*HEAD).fill(2)
  anchor.set([0,1.4,0, 0,1.5,-.1, 0,1.58,.1])
  const blend=neckBlend(anchor),delta=new Float32Array(field.length).fill(1),k=JOINTS*3
  const out=blend(delta,face.neckInfluence)
  assert.equal(out[k],0)
  assert.ok(out[k+3]>0&&out[k+3]<1)
  assert.equal(out[k+6],1)
  assert.equal(blend(delta,1),delta)
  assert.equal(delta[k],1)
})
test('reverse head distance ignores the body and reveals a missed scan surface',()=>{
  const fit=new Float32Array(3*(HEAD+3))
  fit.set([0,0,0, 1,0,0, 0,1,0])
  fit.set([0,0,2, 1,0,2, 0,1,2],3*HEAD)
  const target={variant:'head',positionsCm:new Float32Array([...fit.slice(0,9),...fit.slice(-9)]),
    triangles:Uint32Array.of(0,1,2,3,4,5)}
  const q=scanDistance(fit,target,Uint32Array.of(0,1,2,HEAD,HEAD+1,HEAD+2))
  assert.equal(q.rms,0)
  assert.equal(q.count,HEAD)
  assert.equal(q.reverseGaps.samples,6)
  assert.equal(q.reverseGaps.maxMm,20)
  assert.equal(q.worstScanIndex,3)
})

test('assembled check preserves scale and pose, reports local gaps and restores live work buffers on failure',async()=>{
  const {assembledHead,assemblyReport}=await import('../../src/conform/assembled-check.js')
  const triangle=Float32Array.of(-1,0,0, 1,0,0, 0,2,0)
  const pose={head:original,pose:'test',angles:{head:6},look:{faceFidelity:true}}
  const fit={face:{snapshot:{},templateFit:[]},reconstructedPositionsCm:triangle.map((x,i)=>i%3===0?x+4:x)}
  let restores=0
  const ctx={runtime:{root:{head:{withTemporaryNeutral:(snapshot,render)=>render('dna:temporary')}}},
    draw:()=>restores++,snapshot:()=>structuredClone(pose),fitIdentity:(_,s)=>{
      assert.equal(s.head.preset,'dna:temporary')
      assert.equal(s.head.neckInfluence,.5)
      assert.deepEqual(s.head.expression,{})
      return {restPositions:triangle.map(x=>x*s.head.scale*.01)}
    }}
  const frame=assembledHead(ctx,fit,.5,1.2)
  assert.equal(restores,1)
  assert.ok(Math.abs(frame.positionsCm[3]-frame.positionsCm[0]-2.4)<1e-5)
  assert.equal(pose.head,original)
  const indices=Uint32Array.of(0,1,2)
  const distances=scanDistance(frame.positionsCm,{variant:'head',positionsCm:fit.reconstructedPositionsCm,triangles:indices},indices)
  const report=assemblyReport(frame,distances,[{region:'head',name:'P6',index:0},{region:'head',name:'P36',index:2}])
  assert.equal(report.local.Eyes.samples,1)
  assert.equal(report.local.Neck.samples,1)
  assert.ok(report.forward.rmsMm>0)
  assert.equal(report.reverse.samples,3)
  ctx.fitIdentity=()=>{throw Error('unavailable')}
  assert.throws(()=>assembledHead(ctx,fit,.5,1),/unavailable/)
  assert.equal(restores,2)
})

test('without a Worker the browser can parse, measure and cancel a local scan',async()=>{
  const {readScan,measureScan}=await import('../../src/conform/read-scan.js')
  const file=new File(['v 0 0 0\nv 0 1 0\nv 1 0 0\nf 1 2 3\n'],'triangle.obj')
  const mesh=await readScan(file)
  const target={positionsCm:mesh.positions,triangles:mesh.triangles,variant:'head'}
  const check=await measureScan(mesh.positions,target,null,mesh.triangles)
  assert.equal(check.rms,0)
  assert.equal(check.reverseGaps.rmsMm,0)
  const stop=new AbortController()
  const pending=readScan(file,{signal:stop.signal})
  stop.abort()
  await assert.rejects(pending,{name:'AbortError'})
})

test('moving a seven-point registration mark is one reversible edit, unrelated marks survive',async()=>{
  const {markHistory}=await import('../../src/precision/solve/marks.js')
  const h=markHistory()
  h.place(3,[25,38]);h.place(5,[39,50])
  h.place(3,[50,88]);h.place(3,[50,88])
  assert.throws(()=>h.place(5,[50,88]),/distinct/)
  h.undo()
  assert.deepEqual(h.value,{3:[25,38],5:[39,50]})
  h.replace({1:[42,18]})
  h.undo()
  assert.deepEqual(h.value,{3:[25,38],5:[39,50]})
  h.undo();h.undo()
  assert.deepEqual(h.value,{})
  assert.equal(h.canUndo,false)
})

test('oblique template series preserves measured optional surfaces excluded from alignment',async()=>{
  const base={head:Float32Array.of(0,8,0, -6,1,0, 6,1,0, 0,0,9, 0,-6,-3, 0,0,-8),
    eyeLeft:Float32Array.of(3,1,6, 3.5,1.2,6),teeth:Float32Array.of(-1,-2,5, 1,-2,5, 1,-3,4)}
  for(const [scale,angle,edit] of [[1.08,.66,.03],[.87,-.92,-.05],[.1,1.12,.12]]){
    const measured=structuredClone(base)
    measured.teeth[2]+=edit
    measured.eyeLeft[4]-=edit/2
    const parts=structuredClone(measured)
    for(const points of Object.values(parts)){
      for(let i=0;i<points.length;i+=3){
        const x=points[i],z=points[i+2]
        points[i]=scale*(x*Math.cos(angle)+z*Math.sin(angle))+4
        points[i+1]=scale*points[i+1]-6
        points[i+2]=scale*(z*Math.cos(angle)-x*Math.sin(angle))+2
      }
    }
    const aligned=await alignParts(parts,base)
    assert.deepEqual(Object.keys(aligned.transforms),['head'])
    for(const [name,arr] of Object.entries(measured)){
      assert.ok(aligned.parts[name].every((x,i)=>Math.abs(x-arr[i])<.00001))
    }
  }
})

test('body scale matching reduces withheld errors through a fixed neck and rolls back an unhelpful proposal',async()=>{
  const {assembledHead,matchAssemblyScale}=await import('../../src/conform/assembled-check.js')
  const source=Float32Array.of(0,10,-1, -6,2,0, 6,2,0, 0,0,8, 0,-4,-7, -2,-10,0, 2,-10,0)
  const held=Float32Array.of(-3,1,5, 3,1,5, -2,-3,6, 2,-3,6)
  for(const [body,target,angle] of [[1.025,1.08,.5],[.98,.931,-.7],[1.115,1.161,.97]]){
    const project=(arr,size)=>arr.map((v,i)=>{
      const offset=i-i%3,x=arr[offset],y=arr[offset+1],z=arr[offset+2]
      const scale=y<-9?body:size
      if(i%3===0)return scale*(x*Math.cos(angle)+z*Math.sin(angle))+4
      if(i%3===1)return scale*y+6
      return scale*(z*Math.cos(angle)-x*Math.sin(angle))-2
    })
    const fit={face:{snapshot:{},templateFit:[]},reconstructedPositionsCm:project(source,target)}
    let restores=0
    const ctx={runtime:{root:{head:{withTemporaryNeutral:(s,fn)=>fn('dna:temporary')}}},
      draw:()=>restores++,snapshot:()=>({head:original}),fitIdentity:(_,s)=>({
        restPositions:source.map((v,i)=>.01*v*body*(i>=15?1:s.head.scale))
      })}
    const frame=assembledHead(ctx,fit,.5,1,true)
    assert.equal(restores,1)
    const saved=JSON.parse(JSON.stringify(fittedSettings(original,{preset:'fit'},.5,frame.scale)))
    assert.deepEqual(assembledHead(ctx,fit,.5,saved.scale),frame)
    const expected=project(held,target)
    const error=size=>project(held,size*body).reduce((sum,x,i)=>sum+(x-expected[i])**2,0)
    assert.ok(error(frame.scale)<error(1)*1e-4)
  }
  const evaluate=scale=>({scale,positionsCm:[scale<=1.01?scale:10]})
  assert.equal(matchAssemblyScale(evaluate,[1.2],1).scale,1)
  assert.equal(matchAssemblyScale(evaluate,[.5],1).scale,.8)
})
