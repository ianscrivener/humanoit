// Synthetic only: a tube of skin in a sleeve.
import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferAttribute,BufferGeometry,DoubleSide,Ray,Triangle,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {clothingMask} from '../../src/metahuman/clothing-mask.js'
import {readSkin} from '../../src/clothing/own-skin.js'

const columns=48,step=.004

// Around the y axis, wound outward. seam splits the first column, as a UV does.
function tube(radius,from,rows,seam=false){
  const points=[],triangles=[],meshVertex=[]
  const across=seam?columns+1:columns
  for(let r=0;r<rows;r++)for(let c=0;c<across;c++){
    const a=2*Math.PI*(c%columns)/columns,R=typeof radius==='function'?radius(r):radius
    points.push(R*Math.sin(a),from+step*r,R*Math.cos(a))
    meshVertex.push(r*columns+c%columns)
  }
  for(let r=0;r+1<rows;r++)for(let c=0;c<columns;c++){
    const a=r*across+c,b=r*across+(c+1)%across,d=a+across,e=b+across
    triangles.push(a,b,e,a,e,d)
  }
  return {positions:Float32Array.from(points),triangles:Uint32Array.from(triangles),meshVertex:Uint32Array.from(meshVertex)}
}

// Skin: rows 0..75. Cloth from y=.098 to .202 covers rows 25..50. The margin
// leaves 27..48, and vertices of the rows below head stay.
const rows=76,head=30
function scene({cloth=.056,from=.098,seam=false,split=false}={}){
  const body=tube(.05,0,rows),shirt=tube(cloth,from,27,seam)
  const n=shirt.positions.length/3
  // split: the upper half of the cloth hangs on a second joint.
  const indices=Uint16Array.from({length:n},(_,v)=>split&&shirt.positions[3*v+1]>.149?1:0)
  const joints=['root','top']
  const input={
    garment:{triangles:shirt.triangles,meshVertex:shirt.meshVertex},
    fitted:{positions:shirt.positions,skin:{joints,bindJoints:[0,0,0,0,0,0],influences:1,indices,
      weights:new Float32Array(n).fill(1)}},
    model:{jointNames:joints,triangles:body.triangles,restPositions:body.positions,
      restRotations:Float32Array.from([0,0,0,1,0,0,0,1])},
    headVertices:head*columns,
    poses:[]
  }
  input.poses.push(pose(input))
  return input
}
// The body as given, and the second joint moved by shift.
const pose=(input,{body=input.model.restPositions,shift=0}={})=>({name:'pose',positions:body,
  joints:Float32Array.from([0,0,0,shift,0,0]),rotations:input.model.restRotations,skinMatrices:null})

function hiddenRows({hidden},input){
  const count=input.model.restPositions.length/3
  const bits=Buffer.from(hidden.bits,'base64')
  assert.equal(hidden.count,count)
  assert.equal(bits.length,Math.ceil(count/8))
  return Array.from({length:count/columns},(_,r)=>
    Array.from({length:columns},(_,c)=>{const v=r*columns+c;return bits[v>>3]>>(v&7)&1}).reduce((a,b)=>a+b))
}
const full=(rowCounts,from,to)=>rowCounts.slice(from,to+1).every(n=>n===columns)
const none=(rowCounts,from,to)=>rowCounts.slice(from,to+1).every(n=>n===0)
// Whether all three corners of a skin triangle are hidden.
function gone({hidden},input,f){
  const bits=Buffer.from(hidden.bits,'base64'),{triangles}=input.model
  return [0,1,2].every(k=>bits[triangles[3*f+k]>>3]>>(triangles[3*f+k]&7)&1)
}
// Rows of cloth on the rows of the skin, so their facets line up.
const aligned=cloth=>scene({cloth,from:.1})
// The first triangle of a quad of cloth, and the skin triangle right under it.
const clothFace=(row,c)=>2*(row*columns+c),skinFace=(row,c)=>clothFace(row+25,c)

// A hole in the cloth, a tenth of its triangle wide, over the centre of the skin triangle.
function pierce(input,f){
  const {positions}=input.fitted,{triangles,meshVertex}=input.garment,n=meshVertex.length
  const [a,b,c]=triangles.slice(3*f,3*f+3),outer=[a,b,c],inner=[n,n+1,n+2]
  const points=[...positions]
  for(const v of outer)for(let k=0;k<3;k++){
    const centre=(positions[3*a+k]+positions[3*b+k]+positions[3*c+k])/3
    points.push(centre+.1*(positions[3*v+k]-centre))
  }
  const ring=[0,1,2].flatMap(i=>{
    const j=(i+1)%3
    return [outer[i],outer[j],inner[j],outer[i],inner[j],inner[i]]
  })
  input.fitted.positions=Float32Array.from(points)
  input.garment={triangles:Uint32Array.from([...triangles.slice(0,3*f),...ring,...triangles.slice(3*f+3)]),
    meshVertex:Uint32Array.from([...meshVertex,...inner])}
  input.fitted.skin.indices=new Uint16Array(n+3)
  input.fitted.skin.weights=new Float32Array(n+3).fill(1)
  input.poses=[pose(input)]
  return input
}

test('hides the middle of a sleeve, keeps the margin and the head, and leaves the inputs alone',()=>{
  const input=scene(),before=structuredClone(input)
  const out=clothingMask(input)
  assert.deepEqual(input,before)
  const counts=hiddenRows(out,input)
  assert(full(counts,34,42),counts.join())
  // Head rows are covered by the cloth too.
  assert(none(counts,0,head-1),counts.join())
  assert(none(counts,0,26)&&none(counts,49,rows-1),counts.join())
})

test('cloth beyond the far side of a hand or an arm does not cover it',()=>{
  const input=scene(),arm=tube(.012,.12,16),{model}=input
  const start=model.restPositions.length/3
  for(let i=0;i<arm.positions.length;i+=3){
    arm.positions[i]=.0645+arm.positions[i]*2/3   // 16 mm thick, just outside the sleeve
    arm.positions[i+2]*=2.5                       // 60 mm wide
  }
  model.restPositions=Float32Array.from([...model.restPositions,...arm.positions])
  model.triangles=Uint32Array.from([...model.triangles,...arm.triangles.map(v=>v+start)])
  input.poses=[pose(input)]
  const bits=Buffer.from(clothingMask(input).hidden.bits,'base64')
  for(let v=start;v<start+arm.positions.length/3;v++)assert(!(bits[v>>3]>>(v&7)&1),'vertex '+v)
})

test('gives bits which a saved skin record accepts',()=>{
  const input=scene(),start=head*columns
  input.headVertices=start+3
  const {hidden}=clothingMask(input)
  const count=input.model.restPositions.length/3
  // Least significant bit first: the first three vertices of this byte are head.
  assert.equal(Buffer.from(hidden.bits,'base64')[start/8],0b11111000)
  const text=a=>Buffer.from(a.buffer).toString('base64')
  const record=readSkin({version:1,joints:['root'],bindJoints:[0,0,0],influences:1,
    indices:text(new Uint16Array(3)),weights:text(new Uint16Array(3).fill(65535)),hidden},3)
  assert.equal(record.hidden.count,count)
})

test('a pose which opens a hole gives the skin back',()=>{
  const input=scene({split:true})
  const closed=hiddenRows(clothingMask(input),input)
  assert(full(closed,34,44),closed.join())
  input.poses.push(pose(input,{shift:1}))
  const out=clothingMask(input),open=hiddenRows(out,input)
  assert(out.restored>0)
  // From y=.172 up, out of reach of the cloth left behind, nothing covers the
  // skin any more: no triangle stays hidden.
  for(let f=skinFace(18,0);f<input.model.triangles.length/3;f++)assert(!gone(out,input,f),String(f))
  assert(full(open,31,33),open.join())
})

// The skin lies half a millimetre outside this cloth, so showing it would put a
// patch over the sleeve.
test('a tiny hole does not bring back skin which pokes through all around it',()=>{
  const out=clothingMask(pierce(aligned(.0495),clothFace(12,10)))
  assert.deepEqual(out,clothingMask(aligned(.0495)))
  assert.equal(out.restored,0)
})

test('a wide hole brings back skin even where some of it pokes through',()=>{
  const input=aligned(.0495),{triangles}=input.garment,open=[]
  for(let r=10;r<15;r++)for(let c=8;c<14;c++)open.push(clothFace(r,c)/2)
  input.garment.triangles=triangles.filter((_,i)=>!open.includes(Math.floor(i/6)))
  const out=clothingMask(input)
  for(let r=11;r<14;r++)for(let c=9;c<13;c++){
    assert(!gone(out,input,skinFace(r,c))&&!gone(out,input,skinFace(r,c)+1),r+','+c)
  }
  assert(gone(out,input,skinFace(12,30))&&gone(out,input,skinFace(20,10)))
})

test('one corner is shown to close a hole over one triangle',()=>{
  // The skin is inside the cloth here: nothing speaks against showing it.
  const input=pierce(aligned(.0505),clothFace(12,10)),out=clothingMask(input)
  assert.equal(out.restored,1)
  assert(!gone(out,input,skinFace(12,10)))
})

test('a UV seam of the cloth is not an edge',()=>{
  // Skin pokes through the middle of the sleeve by 10 mm: seen at a flat angle
  // it has no cloth behind it, and only the distance to an open edge tells.
  const bulged=tube(r=>r>=34&&r<=42?.066:.05,0,rows).positions
  const run=seam=>{
    const input=scene({seam})
    input.poses=[pose(input,{body:bulged})]
    return clothingMask(input)
  }
  const whole=run(false)
  assert(full(hiddenRows(whole,scene()),35,41),hiddenRows(whole,scene()).join())
  assert.deepEqual(run(true),whole)
})

test('an empty mask has no hidden bits',()=>{
  const out=clothingMask(scene({cloth:.2}))
  assert.deepEqual(out,{restored:0,empty:true})
})

// The mask relies on these of three-mesh-bvh with indirect trees.
test('indirect trees report the original triangle and keep the distance limits',()=>{
  let seed=1
  const random=()=>(seed=seed*16807%2147483647)/2147483647
  const positions=new Float32Array(9*400),index=Uint32Array.from({length:3*400},(_,i)=>i)
  for(let i=0;i<positions.length;i+=9){
    const at=[random(),random(),random()]
    for(let k=0;k<9;k++)positions[i+k]=at[k%3]+.2*random()
  }
  const before=index.slice()
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(positions,3))
  geometry.setIndex(new BufferAttribute(index,1))
  const tree=new MeshBVH(geometry,{indirect:true,setBoundingBox:false})
  assert.deepEqual(index,before)
  const faces=Array.from({length:400},(_,f)=>new Triangle(...[0,1,2].map(k=>new Vector3().fromArray(positions,9*f+3*k))))
  const point=()=>new Vector3(random(),random(),random())
  let found=0,missed=0,hits=0
  for(let i=0;i<200;i++){
    const p=point(),ray=new Ray(point(),point().subVectors(point(),point()).normalize())
    const distances=faces.map(t=>t.closestPointToPoint(p,new Vector3()).distanceTo(p))
    const best=Math.min(...distances),near=tree.closestPointToPoint(p,{},0,.08)
    // The limit only prunes the tree, so an answer beyond it has to be refused.
    if(best>.08){missed++;assert(!near||near.distance>.08)}
    else{
      found++
      assert(Math.abs(near.distance-best)<1e-6)
      assert(Math.abs(distances[near.faceIndex]-best)<1e-6)
    }
    const along=faces.map((t,f)=>{
      const hit=ray.intersectTriangle(t.a,t.b,t.c,false,new Vector3())
      return hit&&[hit.distance?.(ray.origin)??hit.distanceTo(ray.origin),f]
    }).filter(x=>x&&x[0]<=.4).sort((a,b)=>a[0]-b[0])
    hits+=along.length
    assert.deepEqual(tree.raycast(ray,DoubleSide,0,.4).map(h=>h.faceIndex).sort((a,b)=>a-b),
      along.map(x=>x[1]).sort((a,b)=>a-b))
    assert.equal(tree.raycastFirst(ray,DoubleSide,0,.4)?.faceIndex,along[0]?.[1])
  }
  assert(found>20&&missed>20&&hits>20,[found,missed,hits].join())
})
