import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferAttribute,BufferGeometry,Vector3} from 'three'
import {MeshBVH,CENTER} from 'three-mesh-bvh'
import {legWitness} from '../../src/extremities/leg-witness.js'

test('rest cover keeps the BVH face, point and distance on folds, edges and cutoff misses',()=>{
  const skin=[],faces=[]
  for(let i=-8;i<=8;i++){
    for(const z of [-.03,.03])skin.push(i*.006,Math.abs(i)*.003,z)
  }
  // Scramble face order to exercise the indirect BVH index.
  for(let i=0;i<16;i++){
    const a=2*((13*i)%16)
    faces.push(a,a+1,a+2,a+2,a+1,a+3)
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(new Float32Array(skin),3))
  // Include a single leaf: the query radius is a bound on child boxes only.
  for(const indices of [faces,faces.slice(0,6),[]]){
    g.setIndex(indices)
    const tree=new MeshBVH(g,{strategy:CENTER,indirect:true})
    const find=legWitness(tree,indices,g.attributes.position.array)
    const hit={point:new Vector3()}
    for(const radius of [0,.007,.016,.017,.032]){
      for(const y of [0,.005,-.017,.052]){
        for(let x=-12;x<=12;x++)for(const z of [-.041,0,.041]){
          const p=new Vector3(x*.006,y,z)
          assert.deepEqual(find(p,hit,radius),tree.closestPointToPoint(p,{},0,radius))
        }
      }
    }
  }
  g.dispose()
})
