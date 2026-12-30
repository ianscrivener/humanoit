import test from 'node:test'
import assert from 'node:assert/strict'
import {bindGarment,garmentLegs} from '../../src/clothing/leg-bind.js'

const turn=24
// A tube from the hip down. Rings run along y, side selects the leg.
function tube(out,{x,radius,top,bottom,rows,flare=0}){
  const base=out.p.length/3
  for(let j=0;j<=rows;j++)for(let i=0;i<turn;i++){
    const a=2*Math.PI*i/turn,r=radius+flare*j/rows
    out.p.push(x+r*Math.cos(a),top+(bottom-top)*j/rows,r*Math.sin(a))
  }
  for(let j=0;j<rows;j++)for(let i=0;i<turn;i++){
    const a=base+j*turn+i,b=base+j*turn+(i+1)%turn
    out.t.push(a,b,a+turn,b,b+turn,a+turn)
  }
}
const mesh=(...tubes)=>{
  const out={p:[],t:[]}
  for(const settings of tubes)tube(out,settings)
  return {positions:new Float32Array(out.p),indices:new Uint32Array(out.t)}
}

// Two rigid legs, one joint each, standing close together.
const skin=mesh({x:.085,radius:.06,top:.9,bottom:.1,rows:40},{x:-.085,radius:.06,top:.9,bottom:.1,rows:40})
const count=skin.positions.length/3
const body={triangles:skin.indices,jointNames:['thigh_l','thigh_r','calf_l']}
const ref={positions:skin.positions,joints:[.085,.9,0,-.085,.9,0,.085,.5,0],rotations:[0,0,0,1,0,0,0,1,0,0,0,1],
  skin:{offsets:Uint32Array.from({length:count+1},(_,i)=>i),jointIds:Uint8Array.from({length:count},(_,i)=>i<count/2?0:1),
    weights:new Float32Array(count).fill(1)}}
function apart(distance){
  const positions=skin.positions.slice()
  for(let i=0;i<count;i++)positions[3*i]+=i<count/2?distance:-distance
  return {...ref,positions}
}
function stretch({indices},before,after){
  let worst=0
  const length=(p,a,b)=>Math.hypot(p[3*a]-p[3*b],p[3*a+1]-p[3*b+1],p[3*a+2]-p[3*b+2])
  for(let i=0;i<indices.length;i+=3)for(let k=0;k<3;k++){
    const a=indices[i+k],b=indices[i+(k+1)%3]
    worst=Math.max(worst,length(after,a,b)-length(before,a,b))
  }
  return worst
}
const moved=(garment,frame)=>{
  const out=garment.positions.slice()
  bindGarment(body,ref,garment.positions,garment.indices)(frame,out)
  return out
}

// The bloused hems overlap across the middle.
const trousers=mesh({x:.085,radius:.075,top:.85,bottom:.15,rows:50,flare:.021},
  {x:-.085,radius:.075,top:.85,bottom:.15,rows:50,flare:.021})

test('a wide trouser leg stays with its own leg when the legs part',()=>{
  assert(trousers.positions.some((x,i)=>i%3===0&&i<trousers.positions.length/2&&x<0),'the hems cross the middle')
  const out=moved(trousers,apart(.1))
  assert(stretch(trousers,trousers.positions,out)<1e-4)
  const half=out.length/2
  for(let i=0;i<out.length;i+=3)
    assert(Math.abs(out[i]-trousers.positions[i]-(i<half?.1:-.1))<1e-4)
})

test('the rest pose is unchanged and stitching follows the leg it lies on',()=>{
  const out=moved(trousers,ref)
  assert(out.every((x,i)=>Math.abs(x-trousers.positions[i])<1e-5))
  const legs=garmentLegs(trousers.positions,trousers.indices,.9,.5).legs
  assert.equal(legs[1].length,legs[-1].length)
})

test('tops and undivided skirts keep the shared binding',()=>{
  const top=mesh({x:0,radius:.17,top:1.3,bottom:.95,rows:8})
  const skirt=mesh({x:0,radius:.17,top:.95,bottom:.3,rows:20})
  assert.equal(garmentLegs(top.positions,top.indices,.9,.5),null)
  assert.equal(garmentLegs(skirt.positions,skirt.indices,.9,.5),null)
  assert(moved(skirt,apart(.02)).every(Number.isFinite))
})

test('panels sewn at a low crotch divide below their shared seam',()=>{
  const joined={positions:trousers.positions.slice(),indices:trousers.indices}
  const half=joined.positions.length/2
  // Weld the innermost pair of vertices down to .7 m, as a crotch seam does.
  for(let j=0;joined.positions[3*j*turn+1]>.7;j++){
    const left=3*(j*turn+turn/2),right=half+3*j*turn
    joined.positions[left]=joined.positions[right]=0
    joined.positions[left+2]=joined.positions[right+2]=0
  }
  const split=garmentLegs(joined.positions,joined.indices,.9,.5)
  assert(split.top<=.71&&split.top>.66,'split at '+split.top)
})
