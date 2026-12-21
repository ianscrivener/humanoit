import test from 'node:test'
import assert from 'node:assert/strict'
import {dressForm} from '../../scripts/clothing-cards/form.mjs'
import {createGarment} from '../../src/clothing/wardrobe.js'
import {waistHeight} from '../../src/clothing/pattern-fit.js'
import {cutPanels,refitStretch} from '../../src/clothing/stretch-fit.js'

test('Sand jersey follows flat and projected fronts without adding a fixed chest or shadow',()=>{
  const {body,frame}=dressForm(),item=createGarment('sandTop')
  const waist=waistHeight(frame)
  const curved=cutPanels(body,frame,item)
  const flat=structuredClone(frame)
  for(let i=2;i<flat.positions.length;i+=3)flat.positions[i]=Math.min(.11,flat.positions[i])
  const fitted=cutPanels(body,flat,item)
  assert.deepEqual(fitted.indices,curved.indices)
  const refit=refitStretch(body,flat,item)
  assert.deepEqual(refit.positions,fitted.positions)
  assert.deepEqual(refit.occlusion,fitted.occlusion)
  function front(cut){
    const rows=new Map()
    let peak=-Infinity,shade=0
    for(const [i,region] of cut.regions.entries()){
      if(region!=='jersey')continue
      const x=cut.positions[3*i],h=cut.positions[3*i+1]-waist,z=cut.positions[3*i+2]
      if(z<.06||h<.06||h>.205||Math.abs(x)>.08)continue
      peak=Math.max(peak,z)
      if(Math.abs(x)>.00001)continue
      shade=Math.max(shade,cut.occlusion[i])
      // Both UV halves must still meet at every center-front course.
      const key=h+','+z
      rows.set(key,(rows.get(key)??0)+1)
    }
    assert.ok(rows.size>25)
    for(const count of rows.values())assert.equal(count,2)
    return {peak,shade}
  }
  const a=front(fitted),b=front(curved)
  assert.ok(Math.abs(a.peak-.113)<.002)
  assert.ok(a.shade<.05)
  assert.ok(b.shade>.2)
  let maxBody=-Infinity
  for(let i=0;i<frame.positions.length;i+=3){
    const h=frame.positions[i+1]-waist
    if(h>.06&&h<.205)maxBody=Math.max(maxBody,frame.positions[i+2])
  }
  assert.ok(b.peak-maxBody>.002&&b.peak-maxBody<.007)
})
