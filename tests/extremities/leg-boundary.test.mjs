import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {boundary} from '../../src/extremities/leg-boundary.js'

test('a closer face on one solid does not hide its neighbours after a refit',()=>{
  const frame={ankle:new Vector3(),out:new Vector3(1,0,0),up:new Vector3(0,1,0),front:new Vector3(0,0,1),length:.4}
  // Two triangles per solid. Interleave their depths so the nearest
  // faces do not follow the input or the original tree order.
  const faces=new Uint16Array([0,1,2,3,4,5])
  const sheets=(...heights)=>new Float32Array(heights.flatMap(z=>[-.02,-.02,z,.02,-.02,z,0,.02,z]))
  const bone=(id,positions)=>({part:{id,kind:'bone',positions,indices:faces}})
  const a=bone('femur',sheets(-.002,.015)),b=bone('tibia',sheets(-.006,-.016))
  const skin=sheets(.004,.014)
  const field=boundary([a,b],faces,skin,frame)
  // Signed clearance along the front axis in micrometres. The skin faces inward.
  function gaps(reach){
    const result=[]
    field.clear(new Vector3(),reach,(gap,n)=>{
      assert.ok(gap>0)
      result.push(Math.round(gap*n.z*1e6))
    })
    return result.sort((a,b)=>a-b)
  }
  assert.deepEqual(gaps(.003),[2000])
  assert.deepEqual(gaps(.03),[-4000,2000,6000])
  a.part.positions.set(sheets(-.016,-.003))
  b.part.positions.set(sheets(-.007,-.019))
  field.update(sheets(.011,.005),frame)
  assert.deepEqual(gaps(.0035),[3000])
  assert.deepEqual(gaps(.03),[-5000,3000,7000])
})
