import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {createGarmentMaterial,updateGarmentMaterial} from '../../src/clothing/shader.js'

const uri='data:image/png;base64,AA=='
test('opaque cutout shoe and hosiery use common depth bias; ties favor shoe',()=>{
  const shoe=createGarmentMaterial({shader:'leather',opacity:1,opacityMap:uri},{type:'projectProp',region:'shoe',precompile:true});
  const stocking=createGarmentMaterial({shader:'hosiery',opacity:.7},{type:'stocking',region:'leg',precompile:true});
  const trim=createGarmentMaterial({shader:'woven',opacity:1,opacityMap:uri,opacityCutout:true},{type:'projectProp',region:'trim',precompile:true});
  assert.equal(shoe.polygonOffset,true);
  assert.equal(shoe.polygonOffsetUnits,stocking.polygonOffsetUnits);
  assert.equal(shoe.polygonOffsetFactor,0);
  assert.equal(stocking.depthFunc,T.LessDepth);
  assert.equal(stocking.polygonOffsetUnits,-4);
  assert.equal(trim.polygonOffset,false);
  assert.equal(shoe.depthWrite,true);
  updateGarmentMaterial(shoe,{shader:'leather',opacity:.7,opacityMap:uri});
  assert.equal(shoe.polygonOffset,false);
  assert.equal(shoe.polygonOffsetUnits,0);
  for(const m of [shoe,stocking,trim])m.dispose();
})

test('common offset never reverses real shoe-first depth at far framing',()=>{
  const near=.012,far=80,steps=2**24-1;
  const depth=z=>Math.round((far/(far-near)-far*near/((far-near)*z))*steps);
  for(const z of [2,5.7887,10,15]){
    // Submillimetre spacing is physically positive regardless of camera.
    for(const gap of [.0001,.00025,.0005,.001,.002,.005]){
      const shoe=depth(z)-4, stocking=depth(z+gap)-4;
      assert.ok(!(stocking<shoe));
      const front=depth(z-gap)-4;
      if(depth(z-gap)<depth(z))assert.ok(front<shoe);
    }
    // A stocking still wins a true skin depth tie, using the existing bias.
    assert.ok(depth(z)-4<depth(z));
  }
  const z=10,oldShoe=depth(z),oldStocking=depth(z+.0005)-4;
  assert.ok(oldStocking<=oldShoe,'old policy incorrectly let a covering stocking win');
})
