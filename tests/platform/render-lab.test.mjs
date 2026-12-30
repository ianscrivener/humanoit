import test from 'node:test'
import assert from 'node:assert/strict'
import {OrthographicCamera} from 'three'
import {alignMatches,patchOffset} from '../../scripts/fit/render-lab/alignment.mjs'
import {classify,gates,parityStats,reasons} from '../../scripts/fit/render-lab/confidence.mjs'
import {evaluate,fitRig,zone} from '../../scripts/fit/render-lab/fit.mjs'
import {fitResponse} from '../../scripts/fit/render-lab/response.mjs'
import {hashes,loadPacket,savePacket} from '../../scripts/fit/render-lab/packet.mjs'

test('one shared camera adjustment preserves opposing local errors and ignores held-out landmarks',()=>{
  const marks=Array.from({length:12},(_,i)=>({x:23*i,y:19*i,dx:i%3===1?18:3,dy:i%3===1?-20:-2}))
  const q=alignMatches(marks,400,400,1)
  assert.deepEqual(q,{scale:1,dx:-3,dy:2})
  const p=alignMatches(marks.map(v=>({...v,dx:25,dy:-25})),400,400,.5)
  assert.ok(Math.abs(p.scale-1)<=.030001&&Math.max(Math.abs(p.dx),Math.abs(p.dy))<=12)
  assert.deepEqual(alignMatches([],400,400,1),{scale:1,dx:0,dy:0})
})

test('the alignment check measures an isolated displaced corner and rejects a textureless patch',()=>{
  const a=new Float32Array(64*64),b=a.slice()
  assert.equal(patchOffset(a,b,64,64,32,32),null)
  for(let x=27;x<=37;x++)for(let y=27;y<=37;y++){
    const j=y*64+x
    a[j]=(x*x+y*13+x*y)%37
    b[j+3-2*64]=a[j]*1.4
  }
  const {dx,dy}=patchOffset(a,b,64,64,32,32)
  assert.deepEqual([dx,dy],[3,-2])
})

test('the fitting set rejects brows, lower face and grazing samples',()=>{
  const hit={region:'Forehead',x:26,y:45,z:92,facing:.8}
  assert.equal(zone(hit),'forehead')
  for(const region of ['Eyes','Brows','Lips','Chin','Neck','Under chin','Jaw'])assert.equal(zone({...hit,region}),undefined)
  assert.equal(zone({...hit,region:'Cheeks',y:-31.5}),undefined)
  assert.equal(zone({...hit,facing:.2}),undefined)
})

test('shadow, glare, scatter, uncertain alignment and grooming keep independent rejection flags',()=>{
  const base={value:.4,shadow:0,reflection:.001,scatter:.0005,relight:.1}
  assert.equal(classify(base),0)
  for(const [field,change] of Object.entries({
    unlit:{dark:true},shadow:{shadow:.02},specular:{reflection:.09},scatter:{scatter:.009},
    alignment:{edge:true},hair:{hair:true},unknown:{relight:.49}
  }))assert.equal(classify({...base,...change}),reasons[field])
  assert.equal(classify({...base,reflection:.1,scatter:.02,shadow:.08}),14)
})

test('inactive SSS, missing geometry consent and camera or control failure each block transfer',()=>{
  const ok={geometryApproved:true,alignment:[{accepted:true},{accepted:true}],lighting:{accepted:true},
    settings:{keyShadow:76,scatter:.65},parity:[0,1].map(()=>({meanByte:0,changedFraction:0})),
    views:[0,1].map(()=>({surface:10000,relightResponse:2300,shadowResponse:1100,scatterResponse:2000,
      specularResponse:2100,anchorSupport:1200,anchors:2400,reliable:3400}))}
  assert.ok(gates(ok).ready)
  for(const overrides of [{geometryApproved:false},{settings:{keyShadow:76,scatter:0}},
    {alignment:[{accepted:true},{accepted:false}]},{lighting:{accepted:false}},
    {views:ok.views.map(v=>({...v,shadowResponse:0}))},{views:ok.views.map(v=>({...v,reliable:200}))},
    {parity:[ok.parity[0],parityStats([0,0,0,255],[20,0,0,255])]}]){
    assert.equal(gates({...ok,...overrides}).ready,false)
  }
})

const colors=(value,n=18)=>Uint8Array.from({length:n*4},(_,i)=>i%4===3?255:value)
const settings={lightAngle:0,keyElevation:38,keyPower:100,ambientPower:100,fillPower:100,
  edgePower:100,keyShadow:76,scatter:.78,roughness:.5,shadowDiffusion:.42,specular:.52,exposure:0}
test('a lighting fit cannot hide a regression by consulting the training region twice',()=>{
  const groups=Array.from({length:18},(_,i)=>({name:i%2?'cheek':'temple',ids:[i],hold:i>=13,target:-1,contrast:0}))
  const sets=[groups,groups]
  const unchanged=colors(188)
  const impossible=colors(188)
  for(let i=0;i<13;i++)impossible.fill(110,4*i,4*i+3)
  const wrong=colors(188)
  for(let i=13;i<18;i++)wrong.fill(70,4*i,4*i+3)
  const draw=p=>p===settings?[impossible,impossible]:[wrong,wrong]
  assert.ok(evaluate([wrong,wrong],sets,false).score<evaluate([impossible,impossible],sets,false).score)
  assert.ok(evaluate([wrong,wrong],sets,true).score>evaluate([unchanged,unchanged],sets,true).score)
  const result=fitRig(settings,draw,sets)
  assert.equal(result.settings,settings)
  assert.equal(result.report.active,'baseline')
  const empty=fitRig(settings,draw,[[],[]])
  assert.equal(empty.report.accepted,false)
  const materials=fitResponse(settings,draw,{reflection:[],shadow:[],scatter:[]})
  assert.equal(materials.settings,settings)
  assert.equal(materials.report.scatter.supported,false)
})

test('a private packet round trip preserves geometry hashes, camera and masks and refuses corruption',async()=>{
  const ctx={body:{triangles:new Uint16Array([0,1,2])},s:{head:{},look:{oil:27}}}
  const frame={positions:new Float32Array(9),normals:new Float32Array(9),joints:new Float32Array(3)}
  const a=new Blob(['front']),b=new Blob(['left'])
  const ids=await hashes(ctx,frame,a,b)
  frame.positions[0]=.04
  ctx.s.look.oil=30
  const other=await hashes(ctx,frame,b,a)
  for(const k of ['geometry','look','front','left'])assert.notEqual(ids[k],other[k])
  function view(x,z){
    const camera=new OrthographicCamera(-1,1,1,-1,.1,6)
    camera.position.set(x,0,z);camera.lookAt(0,0,0);camera.updateMatrixWorld()
    return {camera,width:32,height:32,photo:colors(137,1024),render:colors(139,1024),bare:colors(143,1024),
      exclude:new Uint8Array(1024).fill(8),confidence:new Uint8Array(1024).fill(74)}
  }
  const source={report:{hashes:ids},front:view(0,4),left:view(4,0)}
  const file=await savePacket(source)
  const restored=await loadPacket(file)
  assert.deepEqual(restored.report.hashes,ids)
  assert.deepEqual(restored.left.camera.matrixWorld.elements,source.left.camera.matrixWorld.elements)
  assert.equal(restored.front.exclude[285],8)
  assert.equal(restored.left.confidence[54],74)
  assert.equal(restored.front.render[0],139)
  const damaged=new Uint8Array(await file.arrayBuffer())
  damaged[damaged.length-1]^=2
  await assert.rejects(loadPacket(new Blob([damaged])),/Damaged/)
  await assert.rejects(loadPacket(file.slice(0,file.size-1)),/Damaged/)
})

test('conflicting sources may earn separate lights but cannot introduce per-camera material changes',()=>{
  const groups=Array.from({length:24},(_,i)=>({name:i%2?'cheek':'temple',ids:[i],hold:i>=16,target:-1,contrast:0}))
  const matched=colors(188,24),bad=colors(93,24)
  for(let i=0;i<24;i+=2)bad.fill(234,i*4,i*4+3)
  const draw=s=>[0,1].map(k=>{
    const rig=s.views?.[k]??s
    return (rig.lightAngle>100)===!!k?matched:bad
  })
  const result=fitRig(settings,draw,[groups,groups])
  assert.ok(result.report.accepted)
  assert.equal(result.report.mode,'per-view')
  assert.ok(result.report.independent.trial.score<result.report.independent.shared.score*.85)
  assert.equal(result.settings.scatter,settings.scatter)
  for(const rig of result.settings.views){
    assert.ok(!('scatter' in rig)&&!('specular' in rig)&&!('roughness' in rig))
    assert.ok(Math.abs(rig.exposure)<=.6)
  }
})

test('a profile inspection retains a second trough outside the narrow depth section but keeps the veto',async()=>{
  const {profileStrip}=await import('../../scripts/fit/render-lab/diagnostics.mjs')
  const w=120,h=160,x=50,y=48,px=3
  const image=colors(148,w*h),exclude=new Uint8Array(w*h)
  for(const down of [6,22]){
    const row=Math.round(y+(down-8.6)*px)
    for(let j=row-1;j<=row+1;j++)for(let i=x-3;i<=x+3;i++){
      image.fill(61,(j*w+i)*4,(j*w+i)*4+3)
      exclude[j*w+i]=reasons.unknown
    }
  }
  const strip=profileStrip({reference:image},{width:w,height:h,x,y,px,exclude})
  const col=strip.columns.find(c=>c.behindMm===4)
  assert.deepEqual([6,12,22].map(k=>col.reference[k]),[61,148,61])
  assert.deepEqual([6,12,22].map(k=>col.exclude[k]),[64,0,64])
})

test('two validation landmarks cannot lose the larger discrepancy to a rounded rank',async()=>{
  const {measuredPercentile}=await import('../../scripts/fit/render-lab/alignment.mjs')
  assert.ok(measuredPercentile([1.24,10.74],.75)>8)
  assert.equal(measuredPercentile([6,2],.5),4)
  assert.equal(measuredPercentile([],1),null)
})

test('fixed rig replay rejects different references, cameras, geometry, non-normal edits and stale reports',async()=>{
  const {sameReplayInputs}=await import('../../scripts/fit/render-lab/normal-score.mjs')
  const {normalInvariant}=await import('../../scripts/fit/render-lab/packet.mjs')
  const s={look:{scatter:.5},attachments:{},head:{shape:2}}
  const invariant=await normalInvariant({s})
  const variant={...s,look:{...s.look,textureOverrides:true,mapFaceStrength:55,mapFaceDetail:100,mapFaceScatter:75},
    attachments:{mapFaceNormal:{id:'synthetic'}}}
  assert.equal(invariant,await normalInvariant({s:variant}))
  variant.look.scatter=.3
  assert.notEqual(invariant,await normalInvariant({s:variant}))
  const ids={geometry:'same',front:'front',left:'left'}
  const report={hashes:ids,settings:{},dimensions:{width:40,height:45},normalBase:{invariant},
    relights:[{},{}],rakingLights:[{},{}],profileLight:{},alignment:[{},{}]}
  const cameras=[0,1].map(()=>new OrthographicCamera(-1,1,1,-1,.1,6))
  const packet={report,front:{...report.dimensions,camera:cameras[0]},left:{...report.dimensions,camera:cameras[1]}}
  assert.doesNotThrow(()=>sameReplayInputs(report,packet,ids,cameras,invariant))
  for(const name of Object.keys(ids))
    assert.throws(()=>sameReplayInputs(report,packet,{...ids,[name]:'another'},cameras,invariant),/input/)
  assert.throws(()=>sameReplayInputs(report,packet,ids,cameras,'changed'),/other changes/)
  assert.throws(()=>sameReplayInputs({...report,cache:false},packet,ids,cameras,invariant),/same original/)
  const moved=cameras[1].clone()
  moved.position.set(1,0,0);moved.updateMatrixWorld()
  assert.throws(()=>sameReplayInputs(report,packet,ids,[cameras[0],moved],invariant),/camera changed/)
  const mapped={...report,normalBase:{invariant,hasMap:true},hashes:{...ids,look:'same-map'}}
  const check=(look,opts)=>sameReplayInputs(mapped,{...packet,report:mapped},{...ids,look},cameras,invariant,opts)
  assert.throws(()=>check('same-map'),/without an existing Face normal/)
  assert.throws(()=>check('different',{allowMapped:true}),/same look/)
  assert.throws(()=>check(undefined,{allowMapped:true}),/same look/)
  assert.doesNotThrow(()=>check('same-map',{allowMapped:true}))
})

test('a face normal needs the active face sampler, expected detail blend, green polarity and nonempty atlas',async()=>{
  const {normalStatus}=await import('../../scripts/fit/render-lab/normal-score.mjs')
  const width=64,height=32,data=new Uint8Array(width*height*4)
  for(let i=0;i<data.length;i+=4)data.set([128,128,255,255],i)
  const look={textureOverrides:true,mapFaceStrength:65,mapFaceDetail:100,textureDirectX:false}
  const state={look,attachments:{mapFaceNormal:{id:'synthetic'}}}
  const uniforms={customFace:{value:{y:.65}},customFaceDetail:{value:1},customGreen:{value:1},
    customRelief:{value:{isDataArrayTexture:true,image:{width,height,depth:1,data}}}}
  const obj={enabled:true,pending:false,uniforms}
  assert.equal(normalStatus(obj,state).nonflat,0)
  assert.equal(normalStatus(obj,state).scatter,0)
  const active={...state,look:{...look,mapFaceScatter:60}}
  assert.throws(()=>normalStatus(obj,active),/scattering/)
  uniforms.customFaceScatter={value:.6}
  assert.throws(()=>normalStatus(obj,active),/scattering/)
  assert.equal(normalStatus(obj,active,true).scatter,.6)
  uniforms.customFaceScatter.value=0
  data[0]=152
  assert.equal(normalStatus(obj,state).nonflat,1)
  assert.throws(()=>normalStatus({...obj,pending:true},state),/inactive/)
  assert.throws(()=>normalStatus({...obj,enabled:false},state),/inactive/)
  assert.throws(()=>normalStatus(obj,{...state,look:{...look,mapFaceStrength:30}}),/strength/)
  assert.throws(()=>normalStatus(obj,{...state,look:{...look,textureDirectX:true}}),/strength/)
  uniforms.customRelief.value=null
  assert.throws(()=>normalStatus(obj,state),/atlas/)
})

test('normal scores use identical visible rays and separate a shadowed mouth fold from supported pixels',async()=>{
  const {compareNormals}=await import('../../scripts/fit/render-lab/normal-score.mjs')
  const width=16,height=16,n=width*height,i=8*width+8
  const camera=new OrthographicCamera(-.008,.008,.008,-.008,.1,4)
  const mesh={positions:new Float32Array(6136*3),regions:['Cheeks','Eyes']}
  const ray={triangle:new Int32Array(n),depth:new Float32Array(n),facing:[1,1]}
  const view={width,height,camera,photo:colors(145,n),exclude:new Uint8Array(n),
    confidence:new Uint8Array(n).fill(200)}
  const off=colors(145,n),on=off.slice(),normalOff=colors(128,n),normalOn=normalOff.slice()
  // A dim reference spot at the corner is also blocked by the shadow test.
  view.photo.fill(105,i*4,i*4+3)
  on.fill(112,i*4,i*4+3)
  normalOn[4*i]=146
  view.exclude[i]=reasons.shadow
  // Add a small regression on supported skin and two invisible outliers.
  on.fill(151,4*3,4*3+3)
  ray.triangle[0]=-1;ray.triangle[1]=1
  on.fill(20,0,8)
  const groups=compareNormals(view,mesh,ray,{off,on,normalOff,normalOn},true)
  const {visible,baselineSupport,mouthCorner}=groups
  assert.equal(visible.pixels,n-2)
  assert.equal(visible.changed,2)
  assert.equal(visible.better,1)
  assert.equal(visible.worse,1)
  assert.equal(visible.normalPixels,1)
  assert.equal(baselineSupport.pixels,n-3)
  assert.equal(baselineSupport.changed,1)
  assert.ok(baselineSupport.error.improvement<0)
  assert.equal(mouthCorner.better,1)
  assert.ok(mouthCorner.error.improvement>0&&mouthCorner.detail.improvement>0)
  assert.deepEqual(visible,groups.Cheeks)
})

test('the filtered camera and the untouched wizard camera must both match a replay',async()=>{
  const {sameReplayInputs}=await import('../../scripts/fit/render-lab/normal-score.mjs')
  const {cameraMatrices}=await import('../../scripts/fit/render-lab/packet.mjs')
  const {trainingRisk}=await import('../../scripts/fit/render-lab/confidence.mjs')
  const ids={geometry:'shape',front:'a',left:'b'}
  const cameras=[0,1].map(()=>new OrthographicCamera(-1,1,1,-1,.1,6))
  const measured=cameras.map(c=>c.clone())
  measured[1].rotateY(.07)
  const cameraFit=cameras.map((c,i)=>({wizard:cameraMatrices(c),measured:cameraMatrices(measured[i])}))
  const report={hashes:ids,settings:{},dimensions:{width:40,height:45},cameraFit,
    relights:[{},{}],rakingLights:[{},{}],profileLight:{},alignment:[{},{}]}
  const packet={report,front:{...report.dimensions,camera:measured[0]},left:{...report.dimensions,camera:measured[1]}}
  assert.doesNotThrow(()=>sameReplayInputs(report,packet,ids,cameras))
  assert.throws(()=>sameReplayInputs(report,packet,ids,measured),/camera changed/)
  packet.left.camera=cameras[1]
  assert.throws(()=>sameReplayInputs(report,packet,ids,cameras),/camera changed/)
  const mask=new Uint8Array(36)
  mask[2]=mask[35]=1
  assert.deepEqual(Array.from(trainingRisk(mask,{width:6,height:6},{width:2,height:2})),[1,0,0,1])
  assert.throws(()=>trainingRisk(mask,{width:7,height:6},{width:2,height:2}),/risk/)
})

test('signed angular pairs reject chroma, changing albedo, specular, hair and camera risk',async()=>{
  const {angularPairs}=await import('../../scripts/fit/render-lab/angular.mjs')
  const n=20,mesh={index:[0,1,2],anchor:[.03,1.643,.082,.03,1.643,.082,.03,1.643,.082],
    regions:['Forehead'],lip:new Float32Array(9)}
  const normals=[0,-.3,1,0,.3,1,0,.3,1],photo=colors(140,n),base=colors(142,n)
  const ray={triangle:new Int32Array(n),u:Float32Array.from({length:n},(_,i)=>i/(n-1)),v:new Float32Array(n),facing:[.85]}
  const options={mesh,normals,ray,photo,base,bare:base,albedo:base,specular:colors(0,n)}
  for(let i=n/2;i<n;i++)photo.fill(165,4*i,4*i+3)
  const pairs=angularPairs(options)
  assert.equal(pairs.length,1)
  assert.ok(pairs[0].tilt>.35&&pairs[0].target>0)
  const colored=photo.slice()
  for(let i=n/2;i<n;i++)colored[4*i]=215
  for(const changes of [{normals:new Float32Array(9)},{photo:colored},{albedo:photo},
    {bare:colors(120,n)},{specular:colors(150,n)},{risk:new Uint8Array(n).fill(1)}])
    assert.equal(angularPairs({...options,...changes}).length,0)
})

test('local elevation recovery must also pass reserved angular and global measurements',async()=>{
  const {fitAngular}=await import('../../scripts/fit/render-lab/angular.mjs')
  const {linearY}=await import('../../scripts/fit/render-lab/fit.mjs')
  const patches=Array.from({length:18},(_,i)=>({name:i%2?'cheek':'bridge',hold:i>=12,
    ids:[i>=12?1:0],target:Math.log2(linearY(colors(146),0)),contrast:0}))
  const sets=[patches,patches]
  const origin={...settings,keyElevation:7}
  const target=Math.log2(linearY(colors(177),0)/linearY(colors(128),0))
  const pairs=patches.map(p=>({...p,up:[p.hold?3:2],down:[4],target}))
  function trial(veto){
    const draw=rig=>{
      const p=colors(146)
      if(veto==='global'&&rig.keyElevation>8)p.fill(90,4,7)
      p.fill(128+rig.keyElevation,8,11)
      p.fill(veto==='angle'?184-rig.keyElevation:128+rig.keyElevation,12,15)
      p.fill(128,16,19)
      return [p,p]
    }
    const count=sets.map(()=>({training:12,heldOut:6,regions:['cheek','bridge']}))
    const report={count,accepted:true,probes:1,validation:{final:evaluate(draw(origin),sets,true)}}
    return fitAngular({settings:origin,report},draw,sets,[pairs,pairs])
  }
  const recovered=trial()
  assert.ok(recovered.report.angular.retained)
  assert.equal(recovered.settings.keyElevation,49)
  for(const risk of ['global','angle']){
    const result=trial(risk)
    assert.equal(result.report.angular.retained,false)
    assert.equal(result.settings.keyElevation,7)
  }
})

test('a bright large region cannot certify light for a misaligned view or hide a small dark region',async()=>{
  const {lightingEvidence,linearY}=await import('../../scripts/fit/render-lab/fit.mjs')
  const {regionalError}=await import('../../scripts/fit/render-lab/angular.mjs')
  const {gates}=await import('../../scripts/fit/render-lab/confidence.mjs')
  const p=colors(140),target=Math.log2(linearY(p,0))
  const anchors=(name,n,error,hold)=>Array.from({length:n},()=>({ids:[0],target:target+error,contrast:0,name,hold}))
  const samples=[...anchors('forehead',40,.1,false),...anchors('cheek',4,-.7,false),
    ...anchors('nose',2,-.9,false),...anchors('bridge',10,.9,true)]
  assert.ok(Math.abs(regionalError(p,samples,.1)-.2)<1.e-8)
  const view=[...anchors('forehead',28,0,true),...anchors('temple',5,0,true),...anchors('cheek',2,-.75,true)]
  const fit=evaluate([p,p],[view,view],true),aligned=[{accepted:true},{accepted:true}]
  const evidence=lightingEvidence(fit,aligned)
  assert.equal(evidence.global,true)
  assert.deepEqual(evidence.regions[1].rejected,['cheek'])
  assert.equal(evidence.accepted,false)
  const good=view.slice(0,-2),valid=evaluate([p,p],[good,good],true)
  assert.equal(lightingEvidence(valid,aligned).accepted,true)
  const failed=[aligned[0],{accepted:false}]
  assert.equal(lightingEvidence(valid,failed).accepted,false)
  const views=[0,1].map(()=>({surface:6000,relightResponse:2000}))
  assert.equal(gates({alignment:failed,lighting:{accepted:true},views,settings:{},parity:[]}).gates.lighting,false)
  const sparse=anchors('forehead',4,0,true)
  assert.equal(lightingEvidence(evaluate([p,p],[good,sparse],true),aligned).accepted,false)
})

test('a finite-distance key must recover the same contrast on unused regions',async()=>{
  const {fitAngular}=await import('../../scripts/fit/render-lab/angular.mjs')
  const {linearY}=await import('../../scripts/fit/render-lab/fit.mjs')
  const target=Math.log2(linearY(colors(146),0)),keyTarget=[0,1.72,.05]
  const patches=Array.from({length:18},(_,i)=>({name:i%2?'cheek':'bridge',hold:i>=12,ids:[i%2],target,contrast:0}))
  const pairs=patches.map(p=>({...p,up:[p.hold?3:2],down:[4],target:0}))
  const sets=[patches,patches],origin={...settings,views:[{...settings},{...settings}]}
  const trial=correct=>{
    const draw=rig=>rig.views.map(view=>{
      const p=colors(146)
      const matched=view.keySpot&&view.keyDistance===100&&view.keyElevation===27
      if(!matched){
        p.fill(117,0,3)
        p.fill(123,8,11)
      }
      if(!matched||!correct)p.fill(matched?82:122,12,15)
      return p
    })
    const count=sets.map(()=>({training:12,heldOut:6,regions:['cheek','bridge']}))
    const report={count,probes:0,validation:{final:evaluate(draw(origin),sets,true)}}
    return fitAngular({settings:origin,report},draw,sets,[pairs,pairs],()=>{},{keyTarget})
  }
  const fit=trial(true)
  assert.ok(fit.report.angular.retained)
  for(const rig of fit.settings.views){
    assert.equal(rig.keyDistance,100)
    assert.equal(rig.keyElevation,27)
    assert.deepEqual(rig.keyTarget,keyTarget)
  }
  assert.equal(trial(false).settings,origin)
})

test('direct and indirect probes do not attribute an excessive key to ambient occlusion',async()=>{
  const {exposureReport}=await import('../../scripts/fit/render-lab/angular.mjs')
  const {linearY}=await import('../../scripts/fit/render-lab/fit.mjs')
  const patches=[{name:'cheek',ids:[0],hold:true,target:Math.log2(linearY(colors(130),0))}]
  const source={...settings,views:[settings,{...settings,keyPower:0}]}
  const draw=rig=>rig.views.map(v=>colors(v.keyPower?(v.fillPower?200:175):v.ambientPower?(v.fillPower?162:140):65))
  const [a,b]=exposureReport(source,draw,[patches,patches])
  assert.equal(a.cheek.indirectTooBright,1)
  assert.equal(a.cheek.directTooBright,1)
  assert.equal(a.cheek.keyTooBright,1)
  assert.ok(a.cheek.otherDirectFraction>0)
  assert.equal(b.cheek.keyTooBright,0)
  assert.equal(b.cheek.directTooBright,0)
  assert.equal(b.cheek.keyFraction,0)
  assert.equal(source.views[0].keyPower,100)
})
