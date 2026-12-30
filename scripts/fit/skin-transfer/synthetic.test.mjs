import test from 'node:test'
import assert from 'node:assert/strict'
import {OrthographicCamera,PerspectiveCamera,Vector3} from 'three'
import {mapSize as N,packFaceMap,unpackFaceMap} from '../../../src/skin/face-map.js'
import {readSkinFile} from '../../../src/skin/file.js'
import {packLipMap,lipMapWidth,lipMapHeight} from '../../../src/lips/map.js'
import {analyzePair,checkCalibration} from './analysis.mjs'
import {atlasDepth,rasterize,readHit,splat} from './projection.mjs'
import {solveChannels} from './pigment.mjs'
import {verifyResponse} from './validation.mjs'
import {atFixedLight} from './color-rays.mjs'
import {observeColors,validatePairs,calibratedBlush} from './color-observations.mjs'
import {confounds} from './illuminants.mjs'
import {logRgbDistance,responseModel} from './chroma-response.mjs'
import {solveSkinChroma,invertProbe} from './chroma-solve.mjs'
import {createLayer,addSample,mergeLayers} from './chroma-atlas.mjs'
import {packFaceChroma,validateFaceChromaPNG} from '../../../src/skin/face-chroma.js'
import {hashes as fingerprint,loadPacket,savePacket} from '../render-lab/packet.mjs'

const w=128,h=96,n=w*h,look={skin:'#e4b7a6',shade:'studio',skinSource:'studio'}
const hashes={geometry:'0'.repeat(64),look:'1'.repeat(64),front:'2'.repeat(64),left:'3'.repeat(64)}
const gates={geometry:true,alignment:true,lighting:true,shadow:true,shader:true,sss:true,materials:true}

function plane(region='Cheeks'){
  // A tilted rectangular patch visible in both orthographic cameras.
  const positions=Float32Array.of(.023,1.573,.124, .047,1.573,.100, .047,1.591,.100, .023,1.591,.124)
  const index=Uint32Array.of(0,1,2,0,2,3),anchor=positions.slice()
  const lip=Float32Array.of(-24,0,0,-24,0,0,-24,0,0,-24,0,0)
  return {positions,index,anchor,regions:[region,region],lip}
}

function view(side=false){
  const camera=new OrthographicCamera(-.016,.016,.012,-.012,.01,8)
  camera.position.set(.035+(side?4:0),1.582,.112+(side?0:4))
  camera.lookAt(.035,1.582,.112)
  camera.updateMatrixWorld()
  const render=Uint8Array.from({length:n*4},(_,i)=>[180,138,102,255][i%4])
  return {camera,width:w,height:h,pixelsPerMm:4,render,photo:render.slice(),bare:render.slice(),
    confidence:new Uint8Array(n).fill(255),exclude:new Uint8Array(n)}
}
function pair(){
  return {front:view(),left:view(true),report:{ready:true,gates:{...gates},hashes:{...hashes}}}
}
function spot(v,rgb=[175,125,92]){
  for(let y=43;y<=52;y++)for(let x=59;x<=68;x++)v.photo.set(rgb,4*(y*w+x))
}
const center=48*w+64

function measuredField(){
  const lab=pair(),mesh=plane(),passes=visiblePasses(lab)
  const controls=[],step=.08
  const axes=([r,b])=>[-1,1].map(sign=>[lab.front,lab.left].map(v=>{
    const rgba=v.render.slice()
    const color=atFixedLight([180,138,102],sign*r,sign*b)
    for(let i=0;i<n;i++)rgba.set(color,4*i)
    return rgba
  }))
  const probes={red:axes([step,0]),blue:axes([0,step]),step}
  for(const k of ['front','left']){
    const v=lab[k],ray=rasterize(mesh,v.camera,w,h)
    passes[k].lit=v.render
    for(let i=0;i<n;i++){
      const p=readHit(mesh,ray,i)
      if(!p)continue
      const t=.07+.08*Math.exp(-((p.x-37)**2+(p.y+16)**2)/64)
      v.photo.set(atFixedLight([180,138,102],t,.03),4*i)
      if((13*Math.floor(p.x/2.5)+7*Math.floor(p.y/2.5))%5===0)controls.push([v,i])
    }
  }
  return {lab,ids:hashes,passes,probes,mesh,controls}
}

test('signed chroma inverts both native probe axes, withholds both views of the same surface and refuses failed gates',()=>{
  const args=measuredField(),{lab,probes}=args
  const p={i:center,red:.1,blue:-.03}
  assert.ok(invertProbe(p,probes,0,lab.front.render))
  // One display byte at these channel levels is ~0.02 in log chroma.
  assert.ok(Math.abs(p.goal[0]-.1)<.015&&Math.abs(p.goal[1]+.03)<.015)
  assert.ok(!invertProbe(p,{...probes,red:probes.blue},0,lab.front.render))
  const s=solveSkinChroma(args)
  assert.ok(s.report.pass)
  assert.ok(s.samples.length>100)
  assert.ok(s.verify([lab.front.photo,lab.left.photo]).pass)
  assert.ok(!s.verify([lab.front.render,lab.left.render]).pass)
  const counts=s.targets.map(a=>a.filter(p=>p.held).length)
  assert.ok(counts.every(n=>n>100))
  const base=s.samples.map(p=>p.logRG)
  for(const [v,i] of args.controls)v.photo.set(atFixedLight([180,138,102],.08,.06),4*i)
  const next=solveSkinChroma(args)
  assert.deepEqual(next.samples.map(p=>p.logRG),base)
  lab.report.gates.lighting=false
  assert.throws(()=>solveSkinChroma(args),/lighting/)
})

test('opposing visible signals and flat probes produce no signed chroma',()=>{
  const args=measuredField()
  for(let i=0;i<n;i++)args.lab.left.photo.set(atFixedLight([180,138,102],-.14,-.05),4*i)
  const b=solveSkinChroma(args)
  assert.equal(b.report.pass,false)
  assert.equal(b.samples.length,0)
  args.probes.red=args.probes.blue
  assert.ok(!solveSkinChroma(args).report.pass)
})

test('opaque atlas uses native V-up, preserves signed deltas and keeps the lip seam outside both layers',()=>{
  const mesh=plane()
  mesh.tile={index:mesh.index,face:new Uint8Array([1,1]),chart:'original',
    uv:Float32Array.of(.05,.05,.95,.05,.95,.95,.05,.95)}
  const size=128,layer=createLayer(mesh,'skin',{size}),hit={triangle:1,u:.35,v:.45}
  assert.ok(addSample(layer,hit,.21,-.1,.75))
  assert.throws(()=>addSample(layer,{...hit,v:-1},0,0,.3),/Invalid/)
  assert.throws(()=>addSample(layer,hit,0,0,1.5),/Invalid/)
  const atlas=mergeLayers(layer)
  validateFaceChromaPNG(atlas.png)
  assert.ok(atlas.report.active>2)
  const j=4*(Math.floor(.23*size)*size+Math.floor(.365*size))
  assert.deepEqual(Array.from(atlas.rgba.slice(j,j+4)),[204,92,191,255])
  assert.deepEqual(Array.from(atlas.rgba.slice(0,4)),[128,128,0,255])
  const data=packFaceChroma(atlas.rgba.slice())
  const axis=k=>((data[j+k]-128)+(data[j+2+k]-128)/255)*.35/127
  assert.ok(Math.abs(axis(0)-.21*.75)<.002&&Math.abs(axis(1)+.1*.75)<.002)
  mesh.regions.fill('Lip seam')
  const lips=createLayer(mesh,'lips',{size})
  assert.ok(!addSample(lips,hit,.1,.1,1))
  assert.equal(mergeLayers(layer,lips).report.active,0)
  mesh.regions.fill('Lips')
  for(let i=0;i<mesh.anchor.length;i+=3){
    mesh.anchor[i]-=.035;mesh.anchor[i+1]-=.042;mesh.anchor[i+2]=.123
    mesh.lip.set([3,.44,1],i)
  }
  assert.ok(addSample(lips,hit,.17,.08,.8))
  assert.ok(mergeLayers(lips).report.upper>0)
  mesh.lip[2]=mesh.lip[5]=mesh.lip[8]=mesh.lip[11]=.25
  assert.equal(mergeLayers(lips).report.active,0)
})

test('bounded shader response accounts for chart saturation and compact local accents',()=>{
  const distance=logRgbDistance([[1,0,0],[0,1,0]])
  assert.equal(distance([0,0,0],[[-1,1],[-1,1]]),0)
  assert.equal(distance([3,0,0],[[-1,1],[-1,1]]),2)
  assert.equal(distance([0,.21,-.23],[[-1,1],[-1,1]]),.23)
  const one=logRgbDistance([[1,1,1]])
  assert.ok(Math.abs(one([1,2,0],[[0,1]])-1)<1e-9)
  const sample={x:0,y:-23,z:111,native:[202,151,120]}
  const options={...look,faceFidelity:true,skinMapDepth:65,skinMapRed:40,skinMapWarm:30}
  const model=responseModel(options)
  const tint=model.fit(sample,0,.17)
  assert.ok(tint.regionalGap>.01&&tint.regionalGap<tint.chartGap)
  assert.ok(tint.minBlend>0&&tint.minBlend<1)
  const plain=responseModel({...options,faceFidelity:false}).fit(sample,0,.17)
  assert.ok(Math.abs(plain.regionalGap-plain.chartGap)<1e-6)
})

test('held-out illuminant and cast select using only the other regions',()=>{
  const lit=view().render,photo=lit.slice(),ideal=lit.slice(),local=lit.slice(),rows=[]
  for(let j=0;j<20;j++)for(let k=0;k<8;k++){
    const i=8*j+k,isNose=j>=15
    const cast=atFixedLight([180,138,102],.04,-.09)
    const target=atFixedLight(cast,.08,.12)
    rows.push({i,x:j*3,y:0,name:isNose?'nose':'cheek'})
    photo.set(isNose?target:cast,4*i)
    ideal.set(cast,4*i)
    local.set(target,4*i)
  }
  const d=confounds(rows,{photo,render:lit},{lit,alternatives:{ideal,local}})
  assert.equal(d.nose.choice,'ideal')
  assert.equal(d.nose.cells,5)
  assert.equal(d.nose.controlCells,15)
  assert.ok(d.nose.all.local.rms<1e-8)
  assert.ok(Math.abs(d.nose.cast.ratios[1]-.12)<.02)
})

test('broad blush reserves disjoint controls and rejects any revoked or diagnostic-only evidence',()=>{
  const lab=pair(),mesh=plane(),held=[]
  for(const v of [lab.front,lab.left]){
    const ray=rasterize(mesh,v.camera,w,h)
    for(let i=0;i<n;i++){
      const p=readHit(mesh,ray,i)
      if(!p)continue
      const {x,y}=p
      const e=.19*Math.exp(-((x-37)**2+(y+16)**2)/48)
      v.photo.set(atFixedLight([180,138,102],e,-.28*e),4*i)
      if((13*Math.floor(x/3)+7*Math.floor(y/3))%5===0)held.push([v,i])
    }
  }
  const solve=()=>calibratedBlush(mesh,lab,hashes,visiblePasses(lab),{},look)
  const study=solve(),offer=study.propose(1)
  assert.ok(study.report.blush.reserved>1&&study.report.blush.training>24)
  assert.ok(offer.stats.changed>20,JSON.stringify(study.report.blush))
  for(const [v,i] of held)v.photo.set(atFixedLight([180,138,102],-.04,.03),4*i)
  const next=solve()
  assert.equal(next.propose(1).document.skin.faceMap,offer.document.skin.faceMap)
  assert.deepEqual(next.report.trainingValidation,study.report.trainingValidation)
  let checked=0
  for(const k of ['front','left'])next[k].reviewSamples(next.fused.map,(j)=>{
    assert.ok(held.some(([v,i])=>v===lab[k]&&4*i===j))
    checked++
  })
  assert.ok(checked>8)
  const passes=visiblePasses(lab)
  passes.left.risk={}
  assert.throws(()=>calibratedBlush(mesh,lab,hashes,passes,{},look),/diagnostic/)
  for(const key of Object.keys(gates)){
    lab.report.gates[key]=false
    assert.throws(solve,new RegExp(key))
    assert.throws(()=>study.propose(),new RegExp(key))
    lab.report.gates[key]=true
  }
})

function visiblePasses(lab){
  return Object.fromEntries(['front','left'].map(k=>{
    const {render}=lab[k],dark=()=>new Uint8Array(render.length)
    return [k,{pigment:render.slice(),specular:dark(),scatter:dark(),
      noScatter:render.slice(),noShadow:render.slice(),relights:[render.slice(),render.slice()]}]
  }))
}

test('read-only colour study measures incomplete illumination without authorizing a skin',()=>{
  const lab=pair()
  lab.report.ready=false;lab.report.gates.geometry=false;lab.report.gates.lighting=false
  const passes=visiblePasses(lab)
  const out=observeColors(plane(),lab,hashes,passes)
  assert.equal(out.report.importable,false)
  assert.deepEqual(out.report.unresolved,['geometry','lighting'])
  assert.ok(out.report.validation.pairedCells>10)
  assert.equal(out.report.validation.generalizes,false)
  assert.deepEqual(Object.keys(out).sort(),['report','states','weights'])
  assert.throws(()=>analyzePair(plane(),lab,look,hashes),/geometry, lighting/)
  assert.throws(()=>observeColors(plane(),lab,{...hashes,front:'9'.repeat(64)},passes),/Stale/)
  lab.report.gates.sss=false
  assert.throws(()=>observeColors(plane(),lab,hashes,passes),/sss/)
})

test('all seven contamination flags, measured material response and source groom masks veto colour',()=>{
  for(const mode of ['lab','scatter','highlight','groom','cast','shadow','clip']){
    const lab=pair(),passes=visiblePasses(lab),groom={}
    if(mode==='groom')groom.front=new Uint8Array(n).fill(1)
    if(mode==='lab')for(let i=0;i<n;i++)lab.front.exclude[i]=1<<(i%7)
    if(mode==='scatter')passes.front.scatter.fill(200)
    if(mode==='highlight')passes.front.specular.fill(122)
    if(mode==='shadow')passes.front.noShadow.fill(140)
    if(mode==='clip')lab.front.photo.fill(255)
    if(mode==='cast')passes.front.relights[0].fill(144)
    const out=observeColors(plane(),lab,hashes,passes,groom)
    assert.deepEqual(out.report.front.eligible,{},mode)
    assert.equal(out.report.validation.pairedCells,0)
    assert.equal(out.report.left.matched,0)
  }
})

test('neutral brightness alone cannot supply brown pigment and the fixed luminance changes by less than one percent',()=>{
  const rgb=[197,152,124]
  assert.deepEqual(atFixedLight(rgb,0,0),rgb)
  const red=atFixedLight(rgb,.10,-.06)
  const linear=x=>((x/255+.055)/1.055)**2.4
  const Y=([r,g,b])=>.2126*linear(r)+.7152*linear(g)+.0722*linear(b)
  assert.ok(red[0]>rgb[0]&&red[2]<rgb[2])
  assert.ok(Math.abs(Y(red)/Y(rgb)-1)<.01)
  const lab=pair()
  for(const v of [lab.front,lab.left])for(let i=0;i<n;i++)v.photo.set([165,126,93,255],4*i)
  const out=observeColors(plane(),lab,hashes,visiblePasses(lab))
  const skin=out.report.front.regions['left cheek']
  assert.ok(skin.chromaAtNativeLuminance.every((x,i)=>Math.abs(x-skin.nativePigment[i])<=1))
  assert.equal(out.report.validation.generalizes,false)
})

test('five-fold spatial validation rejects conflicting hues and predicts a shared broad patch',()=>{
  for(const sign of [1,-1]){
    const rows=[]
    for(let x=0;x<16;x++)for(let y=0;y<12;y++){
      const tint=.15*Math.exp(-((x-10)**2+(y-5)**2)/24)
      rows.push({name:'left cheek',x,y,fold:(13*x+7*y)%5,front:[tint+.025,-.3*tint],
        left:[sign*tint-.045,.05-sign*.3*tint]})
    }
    const {report}=validatePairs(rows)
    assert.equal(report.generalizes,sign===1)
    assert.equal(report.spatial.left.count,rows.length)
    assert.equal(report.spatial.front.count,rows.length)
    assert.equal(report.otherCameraOnly.count,rows.length*2)
    if(sign===1)assert.ok(report.otherCameraOnly.predicted<1e-8)
  }
})

test('calibration is mandatory, with distinct cameras, both masks and the same four fingerprints',()=>{
  const lab=pair()
  assert.throws(()=>checkCalibration(),/Calibrate/)
  assert.throws(()=>checkCalibration({...lab,left:lab.front},hashes),/independent/)
  for(const key of Object.keys(gates)){
    lab.report.gates[key]=false
    assert.throws(()=>analyzePair(plane(),lab,look,hashes),new RegExp(key))
    lab.report.gates[key]=true
  }
  for(const key of Object.keys(hashes))assert.throws(()=>checkCalibration(lab,{...hashes,[key]:'a'.repeat(64)}),/Stale/)
  delete lab.left.exclude
  assert.throws(()=>checkCalibration(lab,hashes),/exclude/)
  assert.throws(()=>checkCalibration({...pair(),front:{...view(),confidence:new Uint8Array(4)}},hashes),/confidence/)
})

test('the real lab packet round-trips cameras, exclusions and signatures and rejects a changed head',async()=>{
  const mesh=plane(),lab=pair()
  for(const v of [lab.front,lab.left])spot(v)
  lab.front.exclude[center]=8
  const ctx={body:{triangles:mesh.index},s:{head:{},look}},frame={
    positions:mesh.positions,normals:new Float32Array(mesh.positions.length),joints:new Float32Array(3)
  }
  const front=new Blob([lab.front.photo]),side=new Blob([lab.left.photo])
  const ids=lab.report.hashes=await fingerprint(ctx,frame,front,side)
  const encoded=await savePacket(lab),loaded=await loadPacket(encoded)
  const study=analyzePair(mesh,loaded,look,ids)
  assert.equal(study.front.inspect(64,48).reason,'sss')
  assert.ok(study.report.atlas.agree>3)
  const stale=await fingerprint(ctx,{...frame,positions:frame.positions.map(x=>x+.001)},front,side)
  assert.throws(()=>analyzePair(mesh,loaded,look,stale),/Stale calibration/)
  const bytes=new Uint8Array(await encoded.arrayBuffer())
  bytes[bytes.length-1]^=1
  await assert.rejects(loadPacket(new Blob([bytes])),/Damaged/)
})

test('perspective-correct prism samples reproduce pixel centers and nearer protected triangles hide skin',()=>{
  const mesh=plane(),camera=new PerspectiveCamera(37,w/h,.01,1)
  camera.position.set(.035,1.582,.154)
  camera.lookAt(.035,1.582,.112)
  const ray=rasterize(mesh,camera,w,h)
  let tested=0
  for(let i=0;i<n;i+=97){
    const hit=readHit(mesh,ray,i)
    if(!hit)continue
    const p=new Vector3(hit.x,hit.y+1600,hit.z).multiplyScalar(.001).project(camera)
    assert.ok(Math.abs((1+p.x)*w/2-(i%w+.5))<.0001)
    assert.ok(Math.abs((1-p.y)*h/2-(Math.floor(i/w)+.5))<.0001)
    tested++
  }
  assert.ok(tested>30)
  mesh.positions=Float32Array.of(...mesh.positions,...mesh.positions.map((v,i)=>v+(i%3===2?.003:0)))
  mesh.index=Uint32Array.of(...mesh.index,4,5,6,4,6,7)
  mesh.anchor=mesh.positions.slice()
  mesh.lip=Float32Array.of(...mesh.lip,...mesh.lip)
  mesh.regions.push(null,null)
  const hits=rasterize(mesh,view().camera,w,h)
  assert.equal(readHit(mesh,hits,center).region,null)
  const atlas=atlasDepth(mesh)
  let coverage=0
  splat({x:35,y:-18,z:112},atlas,(_,weight)=>coverage+=weight)
  assert.equal(coverage,0)
  splat({x:35,y:-18,z:115},atlas,(_,weight)=>coverage+=weight)
  assert.ok(Math.abs(coverage-1)<1e-4)
})

test('recover a known pigment and redness pair from the native linear-light columns',()=>{
  for(const warm of [0,.5,1]){
    const p=.086,s=.072
    const r=-(.77-.39*warm)*p+.27*s,g=-(.87+.15*warm)*p-.32*s,b=-(.98+.38*warm)*p-.48*s
    const out=solveChannels(.2126*r+.7152*g+.0722*b,r-g,b-g,warm)
    assert.ok(Math.abs(out.pigment-p)<1e-6&&Math.abs(out.redness-s)<1e-6)
    assert.ok(out.confidence>.5)
  }
  assert.equal(solveChannels(-.2,0,0,.5).confidence,0)
})

test('two matching views increment native pigment and redness, retaining sheen, lip chart and protected bytes',()=>{
  const lab=pair()
  for(const v of [lab.front,lab.left])spot(v)
  const bytes=Uint8Array.from({length:N*N*3},(_,i)=>i%3===1?128:i%3===0?7:i%251)
  const baseline={...look,faceMap:packFaceMap(bytes),skinMapDepth:103,skinMapRed:80,
    lipMap:packLipMap(new Uint8Array(lipMapWidth*lipMapHeight*4),'photo'),lipColor:'#993035',lipLowerColor:'#b2627a'}
  const result=analyzePair(plane(),lab,baseline,hashes)
  const sample=result.front.inspect(64,48)
  assert.equal(sample.type,'skin')
  assert.equal(sample.reason,'measured')
  assert.ok(Math.abs(sample.barycentric.reduce((s,v)=>s+v,0)-1)<1e-6)
  assert.ok(result.report.atlas.agree>3)
  const {document,stats}=result.propose()
  assert.ok(stats.pigment>0&&stats.redness>0)
  const after=readSkinFile(document),out=unpackFaceMap(after.faceMap)
  assert.equal(after.lipMap,baseline.lipMap)
  assert.equal(after.lipColor,baseline.lipColor)
  assert.equal(after.lipLowerColor,baseline.lipLowerColor)
  for(let i=0;i<out.length;i++)if(i%3===2||result.fused.map.status[Math.floor(i/3)]!==3)
    assert.equal(out[i],bytes[i])
  assert.deepEqual(unpackFaceMap(baseline.faceMap),bytes)
  lab.report.gates.geometry=false
  assert.throws(()=>result.propose(),/geometry/)
})

test('no candidate from uniform lighting, neutral shadows, a brush exclusion, one-sided evidence or opposing hues',()=>{
  for(const scenario of ['light','shadow','brush','single','conflict']){
    const lab=pair()
    for(const v of [lab.front,lab.left]){
      if(scenario==='light')for(let i=0;i<n;i++)v.photo.set([164,129,97],4*i)
      else spot(v,scenario==='shadow'?[161,123,91]:undefined)
    }
    if(scenario==='brush')lab.front.mask=new Uint8Array(n)
    if(scenario==='single')lab.left.exclude.fill(8)
    if(scenario==='conflict')spot(lab.left,[167,141,109])
    const result=analyzePair(plane(),lab,look,hashes)
    if(scenario==='single')assert.ok(result.report.atlas.frontOnly>0)
    if(scenario==='conflict')assert.ok(result.report.atlas.conflict>0)
    assert.equal(result.propose().document,null,scenario)
  }
})

test('lab rejection flags remove pixels before measuring color, including specular, SSS and hair',()=>{
  const lab=pair()
  const labels=['unlit','shadow','specular','sss','geometry','hair','unknown','uncertain']
  for(let c=0;c<7;c++)lab.front.exclude[center+c]=1<<c
  lab.front.confidence[center+7]=127
  const result=analyzePair(plane(),lab,look,hashes)
  for(const [index,label] of labels.entries()){
    const hit=result.front.inspect(64+index,48)
    assert.equal(hit.reason,label)
    assert.equal(hit.reference,undefined)
  }
})

test('observing the same skin twice is insufficient when only one photo supports the tint',()=>{
  const lab=pair()
  spot(lab.front,[183,137,101])
  const study=analyzePair(plane(),lab,look,hashes)
  assert.equal(study.report.atlas.agree,0)
  assert.equal(study.propose().document,null)
})

test('upper and lower lip tint remain separate from skin and the wet seam',()=>{
  const lab=pair(),mesh=plane('Lips')
  for(let j=0;j<mesh.anchor.length;j+=3){
    mesh.anchor[j]-=.035
    mesh.anchor[j+1]-=.045
    mesh.lip.set([4,j<6?-1:1,1],j)
  }
  for(const v of [lab.front,lab.left])for(let i=0;i<n;i++)v.photo.set(i<center?[170,131,101]:[186,123,95],4*i)
  const result=analyzePair(mesh,lab,look,hashes)
  const regions=result.report.front.regions
  assert.deepEqual(regions['upper lip'].delta,[-10,-7,-1])
  assert.deepEqual(regions['lower lip'].delta,[6,-15,-7])
  assert.equal(result.front.inspect(64,48).type,'protected')
  assert.equal(result.propose().document,null)
})

test('asymmetric beard and brow contrast is measured regionally, never baked into skin',()=>{
  for(const [region,name] of [['Jaw','beard'],['Brows','brow']]){
    const lab=pair()
    for(const v of [lab.front,lab.left])for(let i=0;i<n;i++)
      if(i%w<64&&i%w%7===0)v.photo.set([130,94,82],4*i)
    const result=analyzePair(plane(region),lab,look,hashes)
    const cells=Object.values(result.report.front.cells).map(row=>row.darkDetail?.delta)
    assert.ok(cells.some(x=>x>.08)&&cells.some(x=>x===0))
    assert.ok(result.report.front.regions[name].darkDetail.delta>0)
    assert.equal(result.propose().document,null)
  }
})

test('a fine forehead crease is reported, without painting its shadow',()=>{
  const lab=pair(),mesh=plane('Forehead')
  for(let j=1;j<mesh.anchor.length;j+=3)mesh.anchor[j]+=.061
  for(const v of [lab.front,lab.left])for(let x=32;x<84;x++)v.photo.set([161,123,91],4*(48*w+x))
  const result=analyzePair(mesh,lab,look,hashes)
  assert.ok(result.report.front.regions.Forehead.darkDetail.delta>0)
  assert.ok(result.report.front.regions.Forehead.continuousLines.delta>0)
  assert.equal(result.front.inspect(64,48).reason,'crease')
  assert.equal(result.propose().document,null)
})

test('a hair-only flag allows directional evidence on a brow while suppressing RGB and transfer',()=>{
  const lab=pair()
  for(const v of [lab.front,lab.left]){
    v.exclude.fill(32)
    for(let i=0;i<n;i++)if(i%w%7===0)v.photo.set([130,94,82],4*i)
  }
  const result=analyzePair(plane('Brows'),lab,look,hashes)
  const brow=result.report.front.regions.brow
  assert.equal(brow.reference,null)
  assert.equal(brow.delta,null)
  assert.ok(brow.hairDetailOnly>0&&brow.darkDetail.delta>.08)
  assert.equal(result.front.inspect(64,48).reference,undefined)
  assert.equal(result.propose().document,null)
  lab.front.exclude.fill(32|8)
  assert.equal(analyzePair(plane('Brows'),lab,look,hashes).report.front.regions.brow,undefined)
})

test('a tinted ridge is held back even when the local chroma resembles pigment',()=>{
  const lab=pair(),mesh=plane('Forehead')
  for(let j=1;j<mesh.anchor.length;j+=3)mesh.anchor[j]+=.061
  for(const v of [lab.front,lab.left])for(let x=32;x<84;x++)v.photo.set([175,125,92],4*(48*w+x))
  const result=analyzePair(mesh,lab,look,hashes)
  assert.equal(result.front.inspect(64,48).reason,'crease')
})

test('duplicate cameras, a swapped profile and incomplete evidence fail closed',()=>{
  const lab=pair()
  assert.throws(()=>checkCalibration({...lab,front:lab.left,left:lab.front},hashes),/independent/)
  const incomplete={...lab,front:{...lab.front,photo:new Uint8Array(n)}}
  assert.throws(()=>analyzePair(plane(),incomplete,look,hashes),/matching RGBA/)
  lab.front.bare=null
  lab.left.bare=null
  assert.equal(analyzePair(plane(),lab,look,hashes).propose().document,null)
})

test('a candidate must improve both views, reproduce the calibrated baseline and survive two new lights',()=>{
  const lab=pair()
  for(const v of [lab.front,lab.left])spot(v)
  const study=analyzePair(plane(),lab,look,hashes)
  const prior=[lab.front.render,lab.left.render],improved=[lab.front.photo,lab.left.photo]
  const contrary=view()
  spot(contrary,[187,153,114])
  const bad=[lab.front.photo,contrary.photo]
  const frames=[prior,prior,prior],candidate=[improved,improved,improved]
  assert.ok(verifyResponse(study,lab,frames,candidate).pass)
  assert.equal(verifyResponse(study,lab,frames,frames).pass,false)
  assert.equal(verifyResponse(study,lab,frames,[bad,bad,bad]).pass,false)
  assert.equal(verifyResponse(study,lab,frames,[improved,improved,bad]).pass,false)
  assert.equal(verifyResponse(study,lab,[bad,prior,prior],candidate).pass,false)
  assert.throws(()=>verifyResponse(study,lab,[prior],[improved]),/two relights/)
})
