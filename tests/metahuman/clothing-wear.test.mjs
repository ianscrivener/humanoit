// Synthetic only: a sleeve and two panels of cloth.
import test from 'node:test'
import assert from 'node:assert/strict'
import {openEdges,seams,wearAsStored} from '../../src/metahuman/clothing-wear.js'

const jointNames=['root','head','arm_l','arm_r']

// Metres, y up, to the centimetres with z up of a package.
const stored=points=>Float32Array.from(points.flatMap(([x,y,z])=>[100*x,100*z,100*y]))
const joint=(name,parent,x,y)=>({name,parent,rotation:[0,0,0,1],translation:[x,0,y]})
const rig=()=>[joint('root',-1,0,0),joint('head',0,0,140),joint('arm_l',0,20,100),joint('arm_r',0,-20,100)]
// A character whose joints lie where those of the package are.
const own=(joints=[[0,0,0],[0,1.4,0],[.2,1,0],[-.2,1,0]])=>({jointNames,restJoints:Float64Array.from(joints.flat()),
  restPositions:new Float64Array(3)})

// Weights differ from vertex to vertex: they vary with the side, and with the
// height and depth.
const weightsOf=([x,y,z])=>{
  const side=Math.max(-1,Math.min(1,x/.2)),up=Math.max(0,Math.min(1,(y+z/2)/1.6))
  return [[0,.6*(1-up)],[1,.6*up],[2,.4*(1+side)/2],[3,.4*(1-side)/2]]
}

// A sleeve around the y axis. Its first column is split by a UV seam, so those
// mesh vertices are there twice.
function scene(){
  const columns=64,rows=26,points=[],triangles=[]
  for(let r=0;r<rows;r++)for(let c=0;c<columns;c++){
    const a=2*Math.PI*c/columns
    points.push([.175*Math.sin(a),.611+.025*r,.175*Math.cos(a)])
  }
  for(let r=0;r+1<rows;r++)for(let c=0;c<columns;c++){
    const a=r*columns+c,b=r*columns+(c+1)%columns,d=a+columns,e=b+columns
    triangles.push(a,b,e,a,e,d)
  }
  const meshVertex=[...points.keys()],copies=new Map()
  triangles.forEach((v,i)=>{
    if(v%columns===0&&i%2){
      if(!copies.has(v)){copies.set(v,meshVertex.length);meshVertex.push(v)}
      triangles[i]=copies.get(v)
    }
  })
  return {
    garment:{positions:stored(meshVertex.map(v=>points[v])),meshVertex:Uint32Array.from(meshVertex),
      triangles:Uint32Array.from(triangles),
      skin:{influences:4,indices:Uint16Array.from(points.flatMap(p=>weightsOf(p).map(x=>x[0]))),
        weights:Float32Array.from(points.flatMap(p=>weightsOf(p).map(x=>x[1])))}},
    skeleton:rig()
  }
}

// Two panels of cloth, one above the other, whose edges at the seam lie apart by
// gap metres. Each panel hangs on its own joint.
function panels(gap){
  const at=[[0,0],[.1,0],[0,.1],[.1,.1]]
  // The seam is the edge of two vertices at y=1. The lower panel ends there.
  const points=[...at.map(([x,y])=>[x,.9+y,0]),...at.map(([x,y])=>[x,1+y+(y?0:gap),0])]
  return {
    garment:{positions:stored(points),meshVertex:Uint32Array.from(points.keys()),
      triangles:Uint32Array.of(0,1,3, 0,3,2, 4,5,7, 4,7,6),
      skin:{influences:1,indices:Uint16Array.from(points.keys(),v=>v<4?2:3),weights:new Float32Array(8).fill(1)}},
    skeleton:rig()
  }
}
const record=({joints,influences,indices,weights},s)=>Object.fromEntries(Array.from({length:influences},(_,k)=>
  [joints[indices[s*influences+k]],weights[s*influences+k]]).filter(([,w])=>w))

test('wears a garment as it is stored: no point moves and the weights are the author\'s',()=>{
  const source=scene(),model=own()
  const before=structuredClone({source,model})
  const {positions,skin,...rest}=wearAsStored(source,model)
  assert.deepEqual({source,model},before)
  assert.deepEqual(rest,{})
  const g=source.garment
  assert.equal(positions.length,g.positions.length)
  positions.forEach((v,i)=>assert(Math.abs(v-g.positions[i-i%3+[0,2,1][i%3]]/100)<1e-6))
  g.meshVertex.forEach((id,s)=>{
    for(let k=0;k<4;k++){
      const w=g.skin.weights[4*id+k]
      assert.equal(skin.weights[4*s+k],w)
      if(w)assert.equal(skin.joints[skin.indices[4*s+k]],jointNames[g.skin.indices[4*id+k]])
    }
  })
  skin.joints.forEach((name,j)=>assert.deepEqual(skin.bindJoints.slice(3*j,3*j+3),
    Array.from(model.restJoints.slice(3*jointNames.indexOf(name),3*jointNames.indexOf(name)+3))))
})

test('open edges which lie on each other get one record of weights',()=>{
  const {skin}=wearAsStored(panels(.00004),own())
  for(const s of [2,3,4,5])assert.deepEqual(record(skin,s),{arm_l:.5,arm_r:.5})
  assert.equal(skin.influences,2)
  assert.deepEqual([record(skin,0),record(skin,7)],[{arm_l:1},{arm_r:1}])
  // Further apart they are two edges.
  const apart=wearAsStored(panels(.00006),own()).skin
  assert.deepEqual([record(apart,2),record(apart,4),apart.influences],[{arm_l:1},{arm_r:1},1])
})

test('a seam across a cell of the search is found',()=>{
  // Either side of a multiple of the cell of 5 mm.
  const points=[0,0,0, .01,0,0, 0,.004999,0, 0,.005001,0, .01,.01,0, 0,.01,0]
  const group=seams(Float64Array.from(points),Uint32Array.of(0,1,2, 3,4,5))
  assert.equal(group[2],group[3])
  assert.equal(new Set(group).size,5)
})

test('a place with a vertex inside a panel is not sewn',()=>{
  // A square of four triangles round vertex 4, and a flap whose corner 5 lies on it.
  const points=[0,0,0, .1,0,0, .1,.1,0, 0,.1,0, .05,.05,0, .05,.05,0, .2,.05,0, .2,.1,0]
  const group=seams(Float64Array.from(points),Uint32Array.of(0,1,4, 1,2,4, 2,3,4, 3,0,4, 5,6,7))
  assert.deepEqual(Array.from(group),[0,1,2,3,4,5,6,7])
})

test('a degenerate triangle gives no open edge',()=>{
  assert.deepEqual(openEdges(Uint32Array.of(0,1,2)),[0,1,2])
  // Two corners are copies of one mesh vertex.
  assert.deepEqual(openEdges(Uint32Array.of(0,1,2),Uint32Array.of(0,0,1)),[])
})

test('three vertices of one place are sewn as a whole, to twelve influences which sum to one',()=>{
  const names=Array.from({length:14},(_,i)=>'joint'+i)
  const skeleton=names.map(name=>({name,parent:-1,rotation:[0,0,0,1],translation:[0,0,0]}))
  // Three triangles which meet in one point, each with its own five joints.
  const points=[[0,0,0],[0,0,0],[0,0,0],[.1,0,0],[0,.1,0],[-.1,0,0],[0,-.1,0],[0,0,.1],[0,.1,.1]]
  const lists=points.map((_,v)=>v<3?Array.from({length:5},(_,k)=>[Math.min(13,v*5+k),.2+.01*k]):[[0,1]])
  const garment={positions:stored(points),meshVertex:Uint32Array.from(points.keys()),
    triangles:Uint32Array.of(0,3,4, 1,5,6, 2,7,8),skin:{influences:5,
      indices:Uint16Array.from(lists.flatMap(list=>Array.from({length:5},(_,k)=>list[k]?.[0]??0))),
      weights:Float32Array.from(lists.flatMap(list=>Array.from({length:5},(_,k)=>list[k]?.[1]??0)))}}
  const model={jointNames:names,restJoints:new Float64Array(42),restPositions:new Float64Array(3)}
  const {skin}=wearAsStored({garment,skeleton},model)
  assert.equal(skin.influences,12)
  const [a,b,c]=[0,1,2].map(s=>record(skin,s))
  assert.deepEqual(a,b)
  assert.deepEqual(a,c)
  assert.equal(Object.keys(a).length,12)
  assert(Math.abs(Object.values(a).reduce((s,w)=>s+w)-1)<1e-6)
})

test('refuses a garment made for another body, by the joints which carry weight',()=>{
  // The head is 10 cm off, but nothing hangs on it, and 1.9 mm are allowed.
  wearAsStored(panels(0),own([[0,0,0],[0,1.5,0],[.2,1,0],[-.2,1.0019,0]]))
  assert.throws(()=>wearAsStored(panels(0),own([[0,0,0],[0,1.4,0],[.2,1,0],[-.2,1.0021,0]])),
    /made for another body: the arm_r joint is 2\.1 mm/)
  assert.throws(()=>wearAsStored(panels(0),{...own(),jointNames:['root','head','arm_l','other']}),/no arm_r joint/)
})

test('the joints of a package are found through the rotations of their parents',()=>{
  const h=Math.SQRT1_2,skeleton=[
    {name:'root',parent:-1,rotation:[0,0,0,1],translation:[0,0,0]},
    {name:'head',parent:0,rotation:[0,0,h,h],translation:[0,0,140]},
    {name:'arm_l',parent:1,rotation:[h,0,0,h],translation:[0,-20,-40]},
    {name:'arm_r',parent:2,rotation:[0,0,0,1],translation:[0,0,-40]}]
  wearAsStored({...panels(0),skeleton},own())
})

test('refuses too many vertices and coordinates far outside, before searching',()=>{
  const source=scene(),{garment,skeleton}=source
  assert.throws(()=>wearAsStored({garment:{...garment,meshVertex:new Uint32Array(40001)},skeleton},own()),/40001 vertices/)
  for(const value of [1e20,NaN]){
    const spoil=a=>{const out=a.slice();out[0]=value;return out}
    assert.throws(()=>wearAsStored({garment:{...garment,positions:spoil(garment.positions)},skeleton},own()),
      /package has coordinates/)
    assert.throws(()=>wearAsStored({garment,skeleton:skeleton.map(j=>({...j,translation:spoil(j.translation)}))},own()),
      /package has coordinates/)
    for(const name of ['restPositions','restJoints'])
      assert.throws(()=>wearAsStored(source,{...own(),[name]:spoil(own()[name])}),/character has coordinates/)
  }
})
