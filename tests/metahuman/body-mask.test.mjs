// Synthetic only: tubes of skin in tubes of cloth.
import test from 'node:test'
import assert from 'node:assert/strict'
import {authorHidden,outfitSkin} from '../../src/metahuman/body-mask.js'

const columns=48

// Around the y axis, wound outward.
function tube(radius,rows,{step,from=0}){
  const points=[],triangles=[]
  for(let r=0;r<rows;r++)for(let c=0;c<columns;c++){
    const a=2*Math.PI*c/columns
    points.push(radius*Math.sin(a),from+step*r,radius*Math.cos(a))
  }
  for(let r=0;r+1<rows;r++)for(let c=0;c<columns;c++){
    const a=r*columns+c,b=r*columns+(c+1)%columns,d=a+columns,e=b+columns
    triangles.push(a,b,e,a,e,d)
  }
  return {points,triangles}
}

// Skin of so many rows, and cloth in one piece for each [first,last] of its rows.
// jointOfRow: the joint which carries a row of the skin.
function scene({radius=.05,cloth=.056,rows=76,step=.004,pieces=[[25,50]],jointOfRow=()=>0}={}){
  const body=tube(radius,rows,{step})
  const points=[],triangles=[]
  for(const [from,to] of pieces){
    const piece=tube(cloth,to-from+1,{step,from:from*step}),base=points.length/3
    triangles.push(...piece.triangles.map(v=>v+base))
    points.push(...piece.points)
  }
  const count=body.points.length/3
  return {
    garment:{triangles:Uint32Array.from(triangles)},
    fitted:{positions:Float32Array.from(points)},
    model:{jointNames:['root','spine_04','pelvis'],triangles:Uint32Array.from(body.triangles),
      restPositions:Float32Array.from(body.points),
      skin:{offsets:Uint32Array.from({length:count+1},(_,i)=>i),
        jointIds:Uint32Array.from({length:count},(_,v)=>jointOfRow(Math.floor(v/columns))),
        weights:new Float64Array(count).fill(1)}},
    headVertices:0
  }
}
const span=(from,count)=>Array.from({length:count},(_,i)=>from+i)

const computed={computed:true}
const skinOf=(input,more)=>outfitSkin({...input,...more},()=>computed).mask

// Vertex 0 is of the head. Vertex 3 has two copies in the layout.
const template={count:4,vertex:[0,1,2,3,3],tex:[0,1,2,3,4],faces:Int32Array.of(0,1,2,-1, 1,2,3,-1, 1,2,4,-1),
  uv:Float32Array.of(.5,.5, 1.25,.75, 1.75,.25, 1.25,.75, 1.25,.25)}
// Hides the top left and the bottom right quarter.
const map={width:2,height:2,data:Uint8Array.of(0,255,255,0)}
const bitsOf=({bits})=>Buffer.from(bits,'base64')[0]

test('the map of the author is read in the body tile, from the top, and a seam hides only as a whole',()=>{
  const hidden=authorHidden(map,template,4,1)
  assert.equal(hidden.count,4)
  assert.equal(bitsOf(hidden),0b0110)
  // Both copies on hidden places.
  assert.equal(bitsOf(authorHidden(map,{...template,uv:Float32Array.of(.5,.5, 1.25,.75, 1.75,.25, 1.25,.75, 1.75,.25)},4,1)),
    0b1110)
})

test('a map which cannot be carried over gives nothing',()=>{
  assert.equal(authorHidden(null,template,4,1),undefined)
  assert.equal(authorHidden(map,undefined,4,1),undefined)
  assert.equal(authorHidden(map,template,5,1),undefined)
  assert.equal(authorHidden({...map,data:new Uint8Array(4).fill(255)},template,4,1),undefined)
})

test('the map of the author is used when it carries over, without any measuring',()=>{
  const input=scene()
  const count=input.model.restPositions.length/3
  // The corners read the left half of the map in turn.
  const full={count,vertex:span(0,count),tex:span(0,count),faces:Int32Array.from(span(0,count)),
    uv:Float32Array.from({length:2*count},(_,i)=>i%2?.5:1.25)}
  const authorMask={width:2,height:1,data:Uint8Array.of(0,255)}
  const out=skinOf(input,{authorMask,template:full})
  assert.equal(out.hidden.count,count)
  assert.equal(Buffer.from(out.hidden.bits,'base64').reduce((a,b)=>a+b),255*count/8)
  // Without it, the same garment is measured. So it is with a map which hides
  // everything or nothing.
  const dark={...authorMask,data:Uint8Array.of(0,0)},white={...authorMask,data:Uint8Array.of(255,255)}
  for(const more of [{authorMask:null,template:full},{authorMask},{authorMask,template:{...full,count:count+1}},
    {authorMask:dark,template:full},{authorMask:white,template:full}])
    assert.equal(skinOf(input,more),computed)
})

test('without a map the mask is computed, also for cloth which keeps the skin behind it',()=>{
  const input=scene()
  assert.equal(skinOf(input),computed)
})

test('the category follows the covered skin of the chest and the hips',()=>{
  const jointOfRow=r=>r<38?2:1
  const category=pieces=>outfitSkin(scene({jointOfRow,pieces}),()=>computed).category
  assert.equal(category([[40,74]]),'top')
  assert.equal(category([[1,36]]),'bottom')
  assert.equal(category([[1,74]]),'both')
  assert.equal(category([[30,46]]),'none')
})
