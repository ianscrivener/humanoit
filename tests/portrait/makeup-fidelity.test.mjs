import test from 'node:test'
import assert from 'node:assert/strict'
import {project} from '../../src/app/models.js'
import {normalizeProject} from '../../src/app/storage.js'
import {applyLipPreset,captureLipPreset} from '../../src/lips/recipe.js'
import {complexionUniforms} from '../../src/portrait/complexion.js'
import {checkedMakeup,concealerEnabled,makeupFor,makeupGroups,maskList,shiftFoundation,skinLinear} from '../../src/portrait/makeup.js'
import {makeupMaterial,prepareMakeup} from '../../src/portrait/makeup-material.js'

test('concealer can stand alone, inherit the old switch or leave foundation untouched',async t=>{
  const view=makeupMaterial(),u=view.uniforms
  t.after(view.dispose)
  const creatorMakeup=checkedMakeup({Foundation:{bApplyConcealer:true,Concealer:.91,ConcealerRoughness:.37}})
  const look={creatorMakeup,shade:'studio',skin:'#ba8879',faceFidelity:true}
  assert.deepEqual(maskList(creatorMakeup),['Foundation'])
  await prepareMakeup(creatorMakeup)
  view.update(look)
  assert.equal(u.paintOpacity.value.x,0)
  assert.equal(u.paintExtra.value.x,.91)
  assert.equal(u.paintExtra.value.w,.37)
  const source=u.paintMasks.value
  view.update({...look,faceFidelity:false})
  assert.equal(view.enabled,false)
  assert.equal(u.paintMasks.value,null)
  const f=creatorMakeup.Foundation
  f.bApplyFoundation=true;f.bApplyConcealer=false
  view.update(look)
  assert.notEqual(u.paintMasks.value,source)
  assert.equal(u.paintOpacity.value.x,f.Intensity)
  assert.equal(u.paintExtra.value.x,0)
  const old=checkedMakeup({Foundation:{bApplyFoundation:true}})
  assert.ok(concealerEnabled(old.Foundation))
  old.Foundation.bApplyFoundation=false
  assert.equal(concealerEnabled(old.Foundation),false)
  for(const setting of [{bApplyConcealer:1},{ConcealerRoughness:-1},{ConcealerColor:[0,0,9,1]}])
    assert.throws(()=>checkedMakeup({Foundation:setting}),/Invalid makeup/)
})

test('linked colors track tone, manual pigments survive save and reload and do not change each other',async t=>{
  const view=makeupMaterial(),u=view.uniforms
  t.after(view.dispose)
  const s=project('neutral'),look=s.look
  const m=checkedMakeup({Foundation:{bApplyFoundation:true,PresetIndex:5,Color:[.3,.2,.1,1]},Eyes:{Type:'CatEye'}})
  Object.assign(look,{creatorMakeup:m,faceFidelity:true,shade:'studio',skin:'#815443'})
  await prepareMakeup(m)
  view.update(look)
  const base=u.paintBase.value.clone(),shade=u.paintConceal.value.clone()
  look.skin='#f2c3a6'
  view.update(look)
  assert.ok(!base.equals(u.paintBase.value)&&!shade.equals(u.paintConceal.value))
  assert.deepEqual(makeupFor(look).Foundation.Color,shiftFoundation(skinLinear(look),5))
  m.Foundation.PresetIndex=-1
  m.Foundation.ConcealerColor=[.7,.6,.5,1]
  m.Eyes.PrimaryColor=[.18,.7,.1,1]
  m.Eyes.SecondaryColor=[.3,.12,.68,1]
  const copy=normalizeProject(JSON.parse(JSON.stringify(s)))
  assert.deepEqual(copy.look.creatorMakeup,m)
  copy.look.skin='#8b593c'
  view.update(copy.look)
  for(const [name,color] of [['Base',m.Foundation.Color],['Conceal',m.Foundation.ConcealerColor],
    ['Primary',m.Eyes.PrimaryColor],['Secondary',m.Eyes.SecondaryColor]]){
    assert.deepEqual(u['paint'+name].value.toArray(),color.slice(0,3))
  }
})

test('one texture array preserves every legacy mask texel and reuses the GPU allocation for finish edits',async t=>{
  const view=makeupMaterial(),u=view.uniforms
  t.after(view.dispose)
  const m=checkedMakeup({Foundation:{bApplyFoundation:true},Eyes:{Type:'DoubleMod'},Blush:{Type:'Apple'},Lips:{Type:'Cupid'}})
  const look={creatorMakeup:m,shade:'studio',skin:'#995544'}
  await prepareMakeup(m)
  view.update(look)
  const texture=u.paintMasks.value
  const {width,depth,data}=texture.image
  assert.equal(texture.isDataArrayTexture,true)
  assert.equal(depth,3)
  for(const [k,name] of makeupGroups.entries()){
    const src=u['paint'+name+'Mask'].value.image
    assert.equal(u.paintScale.value.getComponent(k)*width,src.width)
    const offset=2*width*width*u.paintSlices.value.getComponent(k)
    for(let y=0;y<src.height;y++){
      const row=offset+2*y*width
      if(k<2){
        const bytes=src.width*2
        assert.deepEqual(data.subarray(row,row+bytes),src.data.subarray(y*bytes,(y+1)*bytes))
      }else{
        for(let x=0;x<src.width;x++)if(data[row+2*x+k-2]!==src.data[y*src.width+x])assert.fail(name+' texel mismatch')
      }
    }
  }
  m.Eyes.SecondaryStrength=.1;m.Lips.Roughness=.82
  view.update({...look,faceFidelity:true})
  assert.equal(u.paintMasks.value,texture)
  assert.equal(u.paintFinish.value.w,.82)
  assert.equal(u.paintShape.value.y,.1)
  view.update({...look,creatorMakeup:checkedMakeup()})
  assert.equal(view.enabled,false)
  assert.equal(u.paintMasks.value,null)
})

test('wet line and seal transfer through the lip preset without enabling fidelity on another face',t=>{
  const view=complexionUniforms()
  t.after(view.dispose)
  const from=project('neutral'),to=project('neutral')
  Object.assign(from.look,{faceFidelity:true,lipWetness:85})
  from.head.expression={seal:.35}
  const next=normalizeProject(JSON.parse(JSON.stringify(from)))
  applyLipPreset(to,captureLipPreset(next))
  assert.equal(to.head.expression.seal,.35)
  assert.equal(to.look.lipWetness,85)
  view.update(to.look)
  assert.equal(view.uniforms.lipFilm.value.x,0)
  view.update(next.look)
  assert.equal(view.uniforms.lipFilm.value.x,1)
  assert.ok(Math.abs(view.uniforms.lipFilm.value.y-.85)<1e-6)
  to.look.lipWetness=101
  assert.throws(()=>normalizeProject(to),/lip material/)
})
