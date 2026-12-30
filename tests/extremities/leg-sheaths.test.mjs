import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferAttribute,BufferGeometry,BoxGeometry,Matrix4,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {restore} from '../../src/extremities/leg-bundles.js'
import {bindSheaths} from '../../src/extremities/leg-sheaths.js'
import {enclosedVolume} from '../../src/extremities/calf-layers.js'

// Closed synthetic tubes and a moving wall. No body, pose or atlas assets.
function box(id,x,y,z,w,h,d){
  const b=new BoxGeometry(w,h,d).translate(x,y,z)
  return {id,kind:'bone',positions:b.attributes.position.array,indices:b.index.array}
}
function tube(id,sections){
  const p=[],tri=[],m=12
  for(const [start,end,r] of sections){
    const a=p.length/3
    for(const center of [start,end]){
      p.push(...center)
      for(let i=0;i<m;i++){
        const c=r*Math.cos(2*Math.PI*i/m),s=r*Math.sin(2*Math.PI*i/m)
        if(end[2]===start[2])p.push(center[0]+c,center[1],center[2]+s)
        else p.push(center[0]+c,center[1]+s,center[2])
      }
    }
    const n=m+1
    for(let i=0;i<m;i++){
      const b=a+1+i,c=a+1+(i+1)%m
      tri.push(a,c,b,a+n,b+n,c+n,b,c,c+n,b,c+n,b+n)
    }
  }
  return {id,kind:'muscle',positions:Float32Array.from(p),indices:Uint16Array.from(tri)}
}

function fixture(parts,side,register){
  const space={ankle:new Vector3(),out:new Vector3(side,0,0),up:new Vector3(0,1,0),front:new Vector3(0,0,1),length:.4}
  const skin=box('skin',0,.15,.06,.13,.55,.32)
  const links=parts.map(part=>({part,local:part.positions.slice(),bone:part.kind==='bone'}))
  if(side<0)for(const part of [...parts,skin]){
    for(let k=0;k<part.positions.length;k+=3)part.positions[k]*=-1
    part.indices.reverse()
  }
  for(const link of links)link.bind=link.part.positions.slice()
  const update=bindSheaths(links,space,skin.positions,skin.indices,register)
  return {skin,space,update,parts:links.map(t=>t.shell?.output??t.part)}
}

// Require one connected, oriented boundary with positive signed volume.
// A disconnected set of individually capped tendons must not pass.
function solid({positions:p,indices:f}){
  const n=p.length/3,edges=Array.from({length:n},()=>new Set())
  let volume=0
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  for(let i=0;i<f.length;i+=3){
    a.fromArray(p,f[i]*3);b.fromArray(p,f[i+1]*3);c.fromArray(p,f[i+2]*3)
    b.sub(a).cross(c.sub(a))
    assert.ok(b.lengthSq()>0)
    volume+=a.dot(b)
    for(let j=0;j<3;j++){
      const v=f[i+j],w=f[i+(j+1)%3]
      assert.ok(!edges[v].has(w))
      edges[v].add(w)
    }
  }
  assert.ok(volume>0)
  const visited=new Set([0])
  for(const i of visited)for(const j of edges[i]){
    assert.ok(edges[j].has(i))
    visited.add(j)
  }
  assert.equal(visited.size,n)
  assert.equal(n-f.length/2+f.length/3,2)
}

function overlaps(a,b){
  const tree=t=>{
    const g=new BufferGeometry()
    g.setAttribute('position',new BufferAttribute(t.positions,3))
    g.setIndex(new BufferAttribute(t.indices.slice(),1))
    return new MeshBVH(g)
  }
  const x=tree(a),y=a===b?x:tree(b),ix=x.geometry.index.array
  return x.bvhcast(y,new Matrix4(),{intersectsTriangles(p,q,i,j){
    if(a===b){
      if(i>=j)return false
      for(let k=0;k<3;k++)for(let l=0;l<3;l++)if(ix[3*i+k]===ix[3*j+l])return false
    }
    return p.intersectsTriangle(q,null,true)
  }})
}

test('refitting a shank separates intersecting sleeves, bone and moving skin on either side without seek history',()=>{
  for(const sign of [1,-1]){
    const tibia=box('tibia',0,.17,0,.022,.32,.022)
    const sleeve=(id,x,z)=>tube(id,[[[x,.305,z],[x,.045,z],.011]])
    const a=sleeve('a',.016,.002),b=sleeve('b',.030,.004)
    assert.ok(overlaps(a,b)&&overlaps(a,tibia))
    const {update,space,skin,parts:[,x,y]}=fixture([tibia,a,b],sign)
    const start=x.positions.slice(),buffer=x.positions,wall=skin.positions.slice()
    const old=a.positions.slice()
    function check(){
      for(const t of [x,y]){
        solid(t)
        for(const other of [t,tibia,skin])assert.ok(!overlaps(t,other))
      }
      assert.ok(!overlaps(x,y))
    }
    check()
    assert.ok(Math.abs(enclosedVolume(x.positions,x.indices)/enclosedVolume(a.positions,a.indices)-1)<.003)
    for(let i=0;i<wall.length;i+=3)if(wall[i]*sign>0)skin.positions[i]=sign*.038
    update(space,skin.positions)
    check()
    assert.notDeepEqual(x.positions,start)
    update(space,wall)
    assert.equal(x.positions,buffer)
    assert.deepEqual(x.positions,start)
    assert.deepEqual(a.positions,old)
    // The same assembly on its side, not bound to the world's up axis.
    const turn=p=>{
      for(let i=0;i<p.length;i+=3)[p[i+1],p[i+2]]=[-p[i+2],p[i+1]]
      return p
    }
    for(const part of [tibia,a,b])turn(part.positions)
    space.up.set(0,0,1);space.front.set(0,-1,0)
    update(space,turn(wall))
    turn(start)
    assert.ok(x.positions.every((v,i)=>Math.abs(v-start[i])<1e-6))
  }
})

test('only the latest held pose gets the full fit; stepping never displays an unfinished surface',t=>{
  const tibia=box('tibia',0,.17,0,.022,.32,.022)
  const sleeve=tube('a',[[[.025,.305,0],[.025,.045,0],.011]])
  const {space,skin,update,parts:[,shown]}=fixture([tibia,sleeve],1,link=>link.part.positions.set(link.bind))
  const wall=skin.positions.slice(),buffer=shown.positions
  for(let i=0;i<wall.length;i+=3)if(wall[i]>0)wall[i]=.033
  update(space,wall)
  const reference=buffer.slice(),ratio=shown.volumeRatio
  assert.ok(!overlaps(shown,{...skin,positions:wall}))
  const refit=t.mock.method(MeshBVH.prototype,'refit')
  function scrub(points,delta){
    update.live(space,points,link=>{
      if(link.part===sleeve)return
      const p=link.part.positions
      p.set(link.bind)
      for(let k=2;k<p.length;k+=3)p[k]+=delta
    },()=>{})
  }
  function finish(){
    for(let i=0;i<24;i++)if(update.settle())return
    assert.fail('unbounded fit')
  }
  scrub(skin.positions,.004)
  const preview=buffer.slice()
  assert.equal(refit.mock.callCount(),0)
  assert.notDeepEqual(preview,reference)
  assert.ok(Math.abs(enclosedVolume(buffer,shown.indices)/enclosedVolume(sleeve.positions,sleeve.indices)-shown.volumeRatio)<1e-5)
  assert.equal(update.settle(),false)
  assert.ok(refit.mock.callCount()>0)
  assert.deepEqual(buffer,preview)
  const reused=wall.slice()
  scrub(reused,0)
  reused.fill(0)
  finish()
  assert.equal(shown.positions,buffer)
  assert.deepEqual(buffer,reference)
  assert.equal(shown.volumeRatio,ratio)
  assert.equal(update.settle(),true)
  scrub(skin.positions,.004)
  assert.deepEqual(buffer,preview)
})

test('a common trunk with four distal guides has four distinct outlets on a single oriented surface',()=>{
  const tips=[],paths=[[[0,-.016,.001],[0,-.016,.029],.005]]
  for(let i=0;i<4;i++){
    const x=(i-1.5)*.013
    tips.push(box('distal'+(i+2),x,-.05,.176,.003,.003,.003))
    paths.push([[(i-1.5)*.003,-.016,.029],[x,-.016,.173],.00145])
  }
  const stem=tube('extensorDigitorum',paths)
  // Partial imports must not quietly merge four tips into one rod.
  assert.equal(fixture([stem,...tips.slice(1)],1).update,undefined)
  const {parts:[p],space,skin,update}=fixture([stem,...tips],1,link=>link.part.positions.set(link.bind))
  solid(p)
  assert.ok(!overlaps(p,p))
  const xs=[]
  for(let i=0;i<p.positions.length;i+=3)if(p.positions[i+2]>.14)xs.push(p.positions[i])
  xs.sort((a,b)=>a-b)
  assert.equal(xs.filter((x,i)=>!i||x-xs[i-1]>.003).length,4)

  // Turn the distal guides about a hinge across the fork. The outlets
  // can fold back through the rim even when their rings do not overlap.
  function point(angle){
    update.live(space,skin.positions,link=>{
      const p=link.part.positions
      p.set(link.bind)
      for(let i=0;i<p.length;i+=3){
        const z=p[i+2]-.026
        const arm=z*Math.max(0,Math.min(1,.5+z/.008))
        p[i+1]-=arm*Math.sin(angle)
        p[i+2]+=arm*(Math.cos(angle)-1)
      }
    },()=>{})
  }
  point(0)
  const neutral=p.positions.slice()
  point(1.8)
  assert.notDeepEqual(p.positions,neutral)
  solid(p)
  assert.ok(!overlaps(p,p))
  let steps=0
  while(!update.settle())assert.ok(++steps<24)
  solid(p)
  assert.ok(!overlaps(p,p))
  point(0)
  assert.deepEqual(p.positions,neutral)
})

test('a narrow curved strip must not invert its inside diagonal just to meet a volume target',()=>{
  // A 9 mm long elbow between two round sections. No other sections
  // have spare space here, so the constrained volume is below target.
  const n=16,length=.009,radius=.01,indices=[]
  for(let i=0;i<n;i++){
    const j=(i+1)%n
    indices.push(i,j,j+n,i,j+n,i+n,2*n,j,i,2*n+1,i+n,j+n)
  }
  const output={indices:Uint16Array.from(indices),positions:new Float32Array(6*(n+1))}
  const nodes=[0,1].map(i=>{
    const turn=i?.44:-.44
    const axis=new Vector3(0,-Math.sin(turn),Math.cos(turn))
    const rays=Array.from({length:n},(_,k)=>{
      const t=k*2*Math.PI/n
      return new Vector3(Math.cos(t),Math.sin(t)*Math.cos(turn),Math.sin(t)*Math.sin(turn))
    })
    const zeros=()=>new Float64Array(n)
    return {i,at:new Vector3(0,0,i*length),axis,rays,distal:0,offset:i*n,cap:2*n+i,
      r:zeros(),goal:zeros().fill(radius),caps:zeros().fill(1),free:zeros()}
  })
  for(const node of nodes)node.path=nodes
  const baseVolume=Math.PI*radius**2*length
  restore([{nodes,paths:[nodes],output,baseVolume,space:2}])
  solid(output)
  assert.ok(!overlaps(output,output))
  assert.ok(output.volumeRatio>.9&&output.volumeRatio<1)
  assert.equal(output.volumeRatio,enclosedVolume(output.positions,output.indices)/baseVolume)
})
