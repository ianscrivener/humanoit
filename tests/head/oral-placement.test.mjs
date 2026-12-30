import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Matrix4} from 'three'
import {HEAD,JOINTS,TEETH} from '../../src/head/archive.js'
import {seatMouth} from '../../src/head/oral-placement.js'
import {alignParts} from '../../src/conform/alignment.js'
import {generateMouth} from '../../scripts/character-runtime/mouth-shape.mjs'

test('procedural tongue is closed and lining has only an anterior rim',()=>{
  const {positions,triangles,uv,tongueCount}=generateMouth()
  const count=positions.length/3
  assert.equal(count,959)
  assert.equal(uv.length,2*count)
  assert.ok(positions.every(Number.isFinite))
  for(let i=0;i<count;i++){
    const v=uv[2*i+1]
    assert.ok(v>=0&&v<.6)
    assert.equal(v>.30,i<tongueCount)
  }
  const edges=new Set(),seen=new Set()
  for(let i=0;i<triangles.length;i+=3){
    const [a,b,c]=triangles.subarray(i,i+3)
    const side=(x,k)=>positions[3*x+k]-positions[3*a+k]
    const norm=[0,1,2].map(j=>{
      const k=(j+1)%3
      return side(b,j)*side(c,k)-side(b,k)*side(c,j)
    })
    assert.ok(Math.hypot(...norm)>1e-10)
    for(const [x,y] of [[a,b],[b,c],[c,a]]){
      assert.equal(x<tongueCount,y<tongueCount)
      const key=x*count+y
      assert.ok(!seen.has(key))
      seen.add(key)
      if(!edges.delete(y*count+x))edges.add(key)
    }
  }
  assert.equal(new Set(triangles).size,count)
  assert.equal(edges.size,22)
  for(const key of edges)assert.ok(Math.floor(key/count)>=tongueCount)
})

// Two synthetic tripods in local centimetres and three arbitrary soft
// tissue points. A legacy offset must not move any generated vertex.
function sample(){
  const fit=[1,0,0,0,0,1,0,150,0,0,1,0]
  const jaws=[5,3].map((y,i)=>({
    ids:[i*3,i*3+1,i*3+2],width:.04,depth:.03,
    inverse:new Matrix4().makeTranslation(0,-1.5-.01*y,-.11).elements
  }))
  const native=new Float32Array(3*(HEAD+TEETH))
  native.set([-2,5,8,2,5,8,0,5,11,-2,3,8,2,3,8,0,3,11,0,5,7,0,4,7,0,5,7],3*HEAD)
  const toothUV=new Float32Array(2*TEETH).fill(.75)
  toothUV[13]=.51
  toothUV[15]=toothUV[17]=.12
  const teethMask=new Uint8Array(TEETH).fill(1)
  teethMask.fill(0,6,9)
  return {jaws,fit,native,teethMask,toothUV}
}
test('an older offset cannot replace the tongue, even when fitting both jaws',()=>{
  const db=sample(),k=3*(HEAD+JOINTS)
  const input=new Float32Array(k+3*TEETH)
  for(let i=0;i<6;i++)input[k+3*i]=i<3?2:-2
  input.fill(11,k+18,k+27)
  const adjusted=seatMouth(db,input)
  for(const [i,x] of [-2,0,2].entries()){
    assert.ok(Math.abs(adjusted[k+18+3*i]-x)<1e-5)
    assert.ok(Math.abs(adjusted[k+19+3*i])<1e-5)
  }
  assert.equal(input[k+18],11)
  assert.deepEqual(adjusted.slice(0,k+18),input.slice(0,k+18))
  assert.equal(seatMouth({},input),input)
})
test('a loose template aligns using corresponding dental samples only',async()=>{
  const {native,teethMask}=sample(),teeth=native.slice(3*HEAD,3*HEAD+27)
  const imported=teeth.map((v,i)=>i>=18?25:v+2)
  const {parts}=await alignParts({teeth:imported},{teeth,teethMask:teethMask.slice(0,9)},{alignLoose:true})
  assert.ok(parts.teeth.every((x,i)=>Math.abs(x-teeth[i])<1e-5))
  assert.equal(imported.at(-1),25)
})
