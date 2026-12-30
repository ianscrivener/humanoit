import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {fingers,toes} from '../../src/extremities/controls.js'
import {createGarment,editRegion} from '../../src/clothing/wardrobe.js'
import {createJewelry} from '../../src/clothing/jewelry.js'
function fixture(){
  const jointNames=[],joints=[],rotations=[],positions=[],jointIds=[],neighbors=[]
  function joint(name,x,y,z){
    joints.push(x,y,z)
    rotations.push(0,0,0,1)
    return jointNames.push(name)-1
  }
  for(const sign of [1,-1]){
    const side=sign>0?'_l':'_r'
    for(const [i,digit] of [...fingers,...toes].entries()){
      const x=sign*((i<5?.46:.10)+.026*(i%5)),y=i<5?1:.02
      const root=joint(digit+(digit==='thumb'?'_02':'_01')+side,x,y,0)
      joint(digit+(digit==='thumb'?'_03':'_02')+side,x,y,.03)
      const radius=sign>0?.008:.010
      for(let k=0;k<32;k++){
        const angle=k*Math.PI/16
        for(const z of [0,.06]){
          positions.push(x+radius*Math.cos(angle),y+radius*Math.sin(angle),z)
          jointIds.push(root)
          neighbors.push(neighbors.length+(z?-1:1))
        }
      }
    }
  }
  const offsets=Array.from({length:jointIds.length+1},(_,i)=>i)
  const body={anchor:positions,jointNames,offsets,jointIds,weights:jointIds.map(()=>1),topology:{offsets,neighbors}}
  return {body,frame:{positions,joints,rotations,restPositions:positions,restJoints:joints,restRotations:rotations}}
}

test('finger band tilt puts the high edge toward the palm independently of pattern rotation',()=>{
  const {body,frame}=fixture()
  const item=createGarment('silverRing',{digit:'ring',side:'both'})
  const layer=createJewelry(body,()=>frame)
  try{
    for(const turn of [0,-90,90]){
      editRegion(item,'whole','fit','inclination',12)
      editRegion(item,'whole','fit','turn',turn)
      layer.update(frame,item)
      for(const mesh of layer.group.children){
        const sign=mesh.userData.side==='left'?1:-1
        const matrix=mesh.projection.clone().invert().premultiply(mesh.matrix)
        const axis=new Vector3().setFromMatrixColumn(matrix,1).normalize()
        assert.ok(Math.abs(Math.atan2(axis.y*sign,axis.z)-12*Math.PI/180)<1e-7)
        assert.ok(Math.abs(axis.x)<1e-7)
      }
    }
  }finally{layer.dispose()}
})
