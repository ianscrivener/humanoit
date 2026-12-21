import assert from 'node:assert/strict'
import test from 'node:test'
import {Color,Group} from 'three'
import {fiberColor} from '../../src/portrait/fiber-light.js'
import {createBeard} from '../../src/portrait/beard.js'
import {fidelityDefaults,fidelitySettings} from '../../src/portrait/fidelity-settings.js'
import {readFidelity} from '../../src/portrait/fidelity-file.js'
import {preserveMustache} from '../../src/app/auto-align/lower-hair-fit.js'
import {project} from '../../src/app/models.js'
import {bundle,readProject} from '../../src/app/storage.js'
import {bakeFaceGroom} from '../../src/studio/fiber-maps.js'

const layers=['brow','beard','mustache','fuzz']

test('gray brightness keeps the same white subset and original silver at the midpoint, before dye',()=>{
  for(const layer of layers){
    const key=layer+'GrayBrightness'
    const look={mustacheLinked:false,[layer+'Gray']:40,[layer+'Variation']:0}
    const sample=(v,seed,offset=0,extra={})=>fiberColor({...look,[key]:v,...extra},layer,seed,0,new Color(),offset)
    const noise=Math.abs((.2*3917.43+.37)%1-.5)
    const old=new Color(.68,.67,.64).multiplyScalar(1-.36*noise)
    assert.deepEqual(sample(undefined,.2),old)
    assert.deepEqual(sample(50,.2),old)
    assert.ok(sample(0,.2).r<old.r&&sample(100,.2).r>old.r)
    assert.deepEqual(sample(0,.7),sample(100,.7))
    assert.ok(sample(0,.7,.5).r<sample(100,.7,.5).r)
    assert.deepEqual(sample(0,.2,-.5),sample(100,.2,-.5))
    const dye={[layer+'Dye']:100,[layer+'DyeColor']:'#643123'}
    assert.deepEqual(sample(0,.2,0,dye),sample(100,.2,0,dye))
    assert.deepEqual(sample(100,.2,0,dye),new Color('#643123'))
  }
})

test('sparse projects and preserved mustaches keep independent brightness across transfers',async()=>{
  const s=project('neutral')
  assert.deepEqual(readFidelity(s.look),{})
  Object.assign(s.look,{faceFidelity:true,beardDensity:86,beardGray:55})
  for(const [i,layer] of layers.entries()){
    const key=layer+'GrayBrightness'
    assert.equal(fidelityDefaults[key],50)
    assert.equal(fidelitySettings({[key]:NaN})[key],50)
    assert.throws(()=>readFidelity({[key]:101}),/Invalid face setting/)
    s.look[key]=i*30
  }
  const copy=(await readProject(await bundle(s))).look
  for(const layer of layers)assert.equal(copy[layer+'GrayBrightness'],s.look[layer+'GrayBrightness'])
  const separate=preserveMustache(copy)
  assert.equal(separate.mustacheGrayBrightness,copy.beardGrayBrightness)
  assert.deepEqual(fiberColor(copy,'mustache',.2),fiberColor(separate,'mustache',.2))
  assert.notDeepEqual(fiberColor(copy,'mustache',.2),fiberColor({...copy,mustacheLinked:false},'mustache',.2))
})

test('brushed whites recolor clumped strands and shaved export roots without disturbing local dye or geometry',()=>{
  const anchor=new Float32Array(24049*3)
  anchor.set([.041,1.524,.096,.055,1.524,.096,.041,1.536,.096])
  const indices=[0,1,2],uv=[0,0,1,0,0,1],group=new Group()
  const update=createBeard({anchor,triangles:indices},group)
  const body={baseIndex:[0,1,2],indices,uv}
  const figure={body,portrait:{group,face:group}}
  const geometry={attributes:{uv:{array:[0,0,.5,0,0,1]},position:{array:anchor.slice(0,9)}},index:{array:indices}}
  const stroke={region:'beard',radius:23,strength:1,softness:0,points:[[.046,1.53,.096]]}
  function draw(beardGrayBrightness,beardLengthMm){
    const look={faceFidelity:true,beardDensity:100,beardCheeks:100,beardGray:0,beardLengthMm,
      beardGrayBrightness,fuzzDensity:0,fiberOutput:'bake',faceGroom:[
        {...stroke,tool:'gray',value:1},{...stroke,tool:'clump',value:.75},
        {...stroke,tool:'dye',dyeColor:'#833412',tipColor:'#fa5106',radius:3}
      ]}
    update({anchor},look)
    const {hairs,retained}=bakeFaceGroom({figure,look},geometry,16,true)
    assert.ok((beardLengthMm?hairs:retained).length>25)
    const mesh=group.getObjectByName('Beard')
    const data=mesh.userData.faceFibers
    const colors=new Float32Array((beardLengthMm?hairs:retained).flatMap(h=>Array.from(h.color)))
    assert.deepEqual(colors,beardLengthMm?data.colors:data.shavedColors)
    return {colors,points:data.points.slice(),tips:mesh.geometry.attributes.color.array.slice()}
  }
  for(const length of [0,2]){
    const dark=draw(0,length),light=draw(100,length)
    assert.deepEqual(light.points,dark.points)
    assert.ok(light.colors.some((v,i)=>v>dark.colors[i]+.2))
    assert.ok(light.colors.some((v,i)=>v===dark.colors[i]))
    if(length)assert.notDeepEqual(light.tips,dark.tips)
    assert.deepEqual(draw(0,length),dark)
  }
})
