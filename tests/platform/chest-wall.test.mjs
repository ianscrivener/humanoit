import {test} from 'node:test'
import assert from 'node:assert/strict'
import {topology} from '../../src/math/mesh.js'
import {shapeBreasts} from '../../src/epic/breasts.js'

// A curved wall with two raised areas and a fixed centre line.
function fixture(){
  const positions=[],triangles=[],vertex=[]
  for(let y=-8;y<=8;y++)for(let x=-12;x<=12;x++){
    const i=positions.length/3
    const relief=.05*Math.exp(-((Math.abs(x)-5)**2+y*y)/8)
    positions.push(.02*x,1.25+.02*y,.126-.0006*x*x+relief)
    if(!y&&Math.abs(x)===5)vertex.push(i)
    if(x>-12&&y>-8)triangles.push(i-26,i-25,i,i,i-1,i-26)
  }
  const anchor=Float32Array.from(positions)
  const data={anchor,topology:topology(positions.length/3,triangles),contours:[null,null,{vertex}]}
  return {data,rest:{positions:anchor.slice()},center:3*vertex[1]}
}

test('Flat chest can be dragged both ways without moving the other side or leaving residual motion',()=>{
  const {data,rest,center}=fixture(),gesture=new Map()
  const apply=flatten=>shapeBreasts(data,rest,{left:{flatten},physics:{}},gesture)
  const original=apply(0),middle=apply(50),flat=apply(100)
  assert.ok(original.positions[center+2]>middle.positions[center+2])
  assert.ok(middle.positions[center+2]>flat.positions[center+2])
  for(let i=0;i<data.anchor.length;i+=3)if(data.anchor[i]<=0)
    for(let k=i;k<i+3;k++)assert.equal(flat.positions[k],original.positions[k])
  assert.ok(flat.breastCages.find(c=>c.sign>0).bindings.every(pt=>pt.edge===0))
  assert.deepEqual(apply(50).positions,middle.positions)
  assert.deepEqual(apply(0).positions,original.positions)
  assert.deepEqual(rest.positions,data.anchor)
})
