import test from 'node:test'
import assert from 'node:assert/strict'
import {draftTrousers,measureTrousers,shoeClearance,trouserFits} from '../../src/clothing/trousers.js'
import {normalizePattern,meshPattern,edgeLength} from '../../src/clothing/pattern.js'
import {createGarment,packWardrobe,normalizeWardrobe} from '../../src/clothing/wardrobe.js'
import {weld} from '../../src/clothing/pattern-weld.js'

// Synthetic wearer, millimetres. No avatar tables or private geometry.
function mannequin(scale=1){
  const positions=[],joints=[],jointNames=[]
  function joint(name,x,y,z){
    jointNames.push(name)
    joints.push(x*.001*scale,y*.001*scale,z*.001*scale)
  }
  joint('pelvis',0,960,20)
  joint('spine_03',0,1100,20)
  for(const sign of [-1,1]){
    const side=sign>0?'_l':'_r'
    joint('thigh'+side,sign*95,940,19)
    joint('calf'+side,sign*95,530,11)
    joint('foot'+side,sign*95,89,-9)
    joint('ball'+side,sign*95,12,115)
  }
  function ring(cx,y,rx,rz){
    for(let i=0;i<48;i++){
      const a=i*Math.PI/24
      positions.push(scale*.001*(cx+rx*Math.cos(a)),scale*.001*y,scale*.001*rz*Math.sin(a))
    }
  }
  const waist={cm:84*scale,samples:[]}
  for(let y=840;y<1200;y+=10){
    if(y===1050){
      const i=positions.length/3
      waist.samples.push([i,i+1,i+2,1,0,0])
    }
    ring(0,y,y>970?152:180,115)
  }
  for(let y=70;y<840;y+=10)for(const sign of [-1,1])ring(sign*95,y,y>660?81:53,y>660?99:70)
  const p=Float32Array.from(positions)
  const frame={positions:p,restPositions:p.slice(),joints,restJoints:joints,stature:180*scale,tapes:{waist}}
  return {body:{jointNames},frame}
}

test('trouser sizing comes from the wearer and survives pose edits',()=>{
  const {body,frame}=mannequin(),short=mannequin(.85)
  const m=measureTrousers(body,frame)
  assert.ok(m.seat.girth>m.waist.girth)
  assert.ok(measureTrousers(short.body,short.frame).inseam<m.inseam)
  frame.positions.fill(0)
  assert.deepEqual(measureTrousers(body,frame),m)
})

test('the sewn block has only three openings, free hems and a pinned waistband',()=>{
  const {body,frame}=mannequin()
  for(const fit of Object.values(trouserFits)){
    const p=draftTrousers(body,frame,fit)
    const item=createGarment('custom',{pattern:p,baseCoverage:'bottom'})
    const loaded=normalizeWardrobe(packWardrobe({items:[item],selected:item.id})).items[0]
    assert.deepEqual(loaded.pattern,normalizePattern(p,'custom',true))
    const mesh=meshPattern(loaded.pattern,{body,frame,item})
    assert.ok(mesh.positions.every(Number.isFinite))
    assert.ok(mesh.creases.length>100)
    assert.ok(mesh.pins.length>20&&mesh.pins.every(i=>mesh.groups[mesh.panelIds[i]].id.startsWith('band')))
    const {map}=weld(mesh),edges=new Map()
    for(let k=0;k<mesh.indices.length;k+=3)for(let a=0;a<3;a++){
      const i=map[mesh.indices[k+a]],j=map[mesh.indices[k+(a+1)%3]]
      assert.notEqual(i,j)
      const key=Math.min(i,j)*65536+Math.max(i,j)
      edges.set(key,(edges.get(key)??0)+1)
    }
    const boundary=new Map()
    for(const [key,n] of edges){
      assert.ok(n<=2)
      if(n!==1)continue
      const a=key>>>16,b=key%65536
      for(const [i,j] of [[a,b],[b,a]])boundary.set(i,[...boundary.get(i)??[],j])
    }
    let loops=0
    while(boundary.size){
      let i=boundary.keys().next().value
      do{
        const pair=boundary.get(i)
        assert.equal(pair.length,2)
        boundary.delete(i)
        i=pair.find(j=>boundary.has(j))
      }while(i!=null)
      loops++
    }
    assert.equal(loops,3)
    const hem=id=>edgeLength(p.panels.find(panel=>panel.id===id+'Left'),id==='front'?5:8)
    assert.ok(Math.abs(hem('front')+hem('back')-fit.hem)<.2)
  }
})

test('optional pleats have real surplus cloth and shoe clearance preserves the body',()=>{
  const {body,frame}=mannequin()
  const p=draftTrousers(body,frame,{pleat:18,press:0})
  assert.equal(p.seams.filter(s=>s.ease).length,2)
  const m=meshPattern(normalizePattern(p,'custom',true),{body,frame})
  assert.ok(!m.creases&&m.positions.every(Number.isFinite))
  const saved=frame.positions.slice()
  assert.notDeepEqual(shoeClearance(body,frame,25),saved)
  assert.deepEqual(frame.positions,saved)
})
