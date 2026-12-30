import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3,Quaternion} from 'three'
import {evaluateRegionalFit,regionalFitRecipes} from '../../src/clothing/regional-fit-recipes.js'
const q=new Quaternion().setFromAxisAngle(new Vector3(1,2,3).normalize(),.74)
const transform=(a,point=true)=>new Vector3(...a).applyQuaternion(q).add(point?new Vector3(.3,1.2,-.4):new Vector3()).toArray()
const poses=['rest','oblique']
const check=(id,kind,limits)=>({id,kind,input:id,poses,limits})
const rings=(gap=0.001,warp=0)=>Array.from({length:36},(_,i)=>{
  const t=i*2*Math.PI/36,n=[Math.cos(t),0,Math.sin(t)]
  return {surface:n.map(x=>x*.04),part:[n[0]*(.04+gap),warp*(i===8),n[2]*(.04+gap)],normal:n}
})
const translateSamples=s=>s.map(x=>({surface:transform(x.surface),part:transform(x.part),normal:transform(x.normal,false)}))
test('elastic band evaluates full 3D ring, signed clearance, and planar seating across poses',()=>{
  const r=rings(),recipe={checks:[check('contact','contact',{minGap:0,maxGap:.002,maxTangent:.0001}),
    check('band','band',{maxAxialSpread:.0002})]}
  const rest={contact:r,band:{origin:[0,0,0],axis:[0,1,0],points:r.map(x=>x.part)}}
  const oblique={contact:translateSamples(r),band:{origin:transform([0,0,0]),axis:transform([0,1,0],false),points:r.map(x=>transform(x.part))}}
  assert.equal(evaluateRegionalFit(recipe,{rest,oblique}).pass,true)
  assert.equal(evaluateRegionalFit(recipe,{rest}).pass,false)
  const warped=rings(.001,.003)
  const defect={contact:warped,band:{...rest.band,points:warped.map(x=>x.part)}}
  assert.equal(evaluateRegionalFit(recipe,{rest: defect,oblique}).pass,false)
  assert.equal(evaluateRegionalFit(recipe,{rest:{...rest,contact:rings(-.001)},oblique}).pass,false)
})
test('seam and bow contact detect detached joins and floating or penetrating parts',()=>{
  const recipe={checks:[check('join','seam',{maxGap:.001}),check('tail','contact',{minGap:.0005,maxGap:.003,maxTangent:.001})]}
  const join=[{a:[0,0,0],b:[.0005,0,0]}],tail=[{surface:[0,0,0],normal:[0,0,1],part:[0,0,.001]}]
  const rest={join,tail},oblique={join:join.map(x=>({a:transform(x.a),b:transform(x.b)})),tail:translateSamples(tail)}
  assert.equal(evaluateRegionalFit(recipe,{rest,oblique}).pass,true)
  assert.equal(evaluateRegionalFit(recipe,{rest:{join:[{a:[0,0,0],b:[0,.004,0]}],tail},oblique}).pass,false)
  assert.equal(evaluateRegionalFit(recipe,{rest:{join,tail:[{...tail[0],part:[0,0,.010]}]},oblique}).pass,false)
  assert.equal(evaluateRegionalFit(recipe,{rest:{join,tail:[{...tail[0],part:[0,0,-.001]}]},oblique}).pass,false)
})
test('rigid scaling preserves edges, rejects warp, out-of-range scaling and reflection, checks floor',()=>{
  const source=[[0,0,0],[.02,0,0],[0,.03,0],[0,0,.04]],edges=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]]
  const fitted=source.map(x=>transform(x.map(v=>v*1.02)))
  const shape={source,fitted,edges,orientation:[0,1,2,3],scale:1.02}
  const recipe={checks:[check('shape','rigidScale',{minScale:.95,maxScale:1.05,maxEdgeError:.00001}),check('floor','floor',{minGap:-.0001,maxSupportGap:.001})]}
  const frame={shape,floor:[0,.003,.004]}
  assert.equal(evaluateRegionalFit(recipe,{rest:frame,oblique:frame}).pass,true)
  for(const defect of [{...shape,scale:1.08},{...shape,fitted:fitted.map((x,i)=>i===1?[x[0]+.003,x[1],x[2]]:x)}, {...shape,fitted:source.map(x=>transform(x.map((v,i)=>v*1.02*(i===0?-1:1))))}]){
    assert.equal(evaluateRegionalFit(recipe,{rest:{...frame,shape:defect},oblique:frame}).pass,false)
  }
  for(const gaps of [[-.002,0],[.004,.005]])assert.equal(evaluateRegionalFit(recipe,{rest:{...frame,floor:gaps},oblique:frame}).pass,false)
})
test('recipe registry covers existing accessory families and invalid or missing data cannot pass',()=>{
  assert.deepEqual(regionalFitRecipes['rigid-shoe'],['rigidScale','contact','floor'])
  assert.ok(regionalFitRecipes['elastic-band'].includes('band'))
  assert.equal(evaluateRegionalFit({checks:[]},{}),null)
  assert.equal(evaluateRegionalFit({checks:[check('x','unknown',{})]},{}),null)
  assert.equal(evaluateRegionalFit({checks:[check('x','contact',{minGap:0,maxGap:.001,maxTangent:.001})]},{rest:{x:[]},oblique:{x:[]}}).pass,false)
})
test('finger ring axial seat rejects knuckle placement even if the bore clears skin',()=>{
  const recipe={checks:[check('seat','axialSeat',{minFraction:.22,maxFraction:.55})]}
  const ring=y=>Array.from({length:24},(_,i)=>{const a=i*Math.PI/12;return [.008*Math.cos(a),y+(i%2===0?-.001:.001),.008*Math.sin(a)]})
  const rest={seat:{origin:[0,0,0],end:[0,.04,0],points:ring(.016)}}
  const oblique={seat:{origin:transform([0,0,0]),end:transform([0,.04,0]),points:ring(.016).map(p=>transform(p))}}
  assert.equal(evaluateRegionalFit(recipe,{rest,oblique}).pass,true)
  assert.equal(evaluateRegionalFit(recipe,{rest:{seat:{...rest.seat,points:ring(.026)}},oblique}).pass,false)
  assert.equal(evaluateRegionalFit(recipe,{rest:{seat:{...rest.seat,end:[0,0,0]}},oblique}).pass,false)
  assert.ok(regionalFitRecipes['finger-ring'].includes('axialSeat'))
})
