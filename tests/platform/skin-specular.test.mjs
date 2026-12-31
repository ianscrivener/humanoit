import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {layerGLSL} from '../../src/skin/texture-layers.js'
import {channels,textureSlots,createOverrides,overrideGLSL} from '../../src/studio/overrides.js'
import {fabricGLSL} from '../../src/studio/fabric.js'

const size=32
// Just enough of an opaque 2D canvas. Images draw over what is there and it
// always reads back with alpha 255.
function canvas(){
  const c={width:0,height:0}
  let data
  const pixels=()=>{
    if(data?.length!==4*c.width*c.height)data=new Uint8ClampedArray(4*c.width*c.height)
    return data
  }
  const at=(x,y)=>4*(c.width*y+x)
  const context={
    fillStyle:'#000000',
    fillRect(x,y,w,h){
      const rgb=[1,3,5].map(i=>parseInt(context.fillStyle.slice(i,i+2),16)),d=pixels()
      for(let j=0;j<h;j++)for(let i=0;i<w;i++)d.set([...rgb,255],at(x+i,y+j))
    },
    drawImage(image,x,y,w,h){
      const d=pixels()
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const source=image.at(Math.floor(i*image.width/w),Math.floor(j*image.height/h))
        const k=at(x+i,y+j),alpha=source[3]/255
        for(let n=0;n<3;n++)d[k+n]=source[n]*alpha+d[k+n]*(1-alpha)
        d[k+3]=255
      }
    },
    getImageData(x,y,w,h){
      const d=pixels(),out=new Uint8ClampedArray(4*w*h)
      for(let j=0;j<h;j++)out.set(d.subarray(at(x,y+j),at(x+w,y+j)),4*w*j)
      return {data:out,width:w,height:h}
    },
    putImageData(image,x,y){
      const d=pixels(),row=4*image.width
      for(let j=0;j<image.height;j++)d.set(image.data.subarray(row*j,row*(j+1)),at(x,y+j))
    }
  }
  c.getContext=()=>context
  return c
}
// An asset id names its picture: a gray level or [r,g,b,a], flat or per pixel.
const pictures=new Map()
const picture=(value,side=size)=>{
  const id='asset'+pictures.size
  pictures.set(id,{value,side})
  return {id}
}
const attach=maps=>Object.fromEntries(Object.entries(maps).map(([slot,value])=>[slot,value.id?value:picture(value)]))
function setup(t){
  const old={document:globalThis.document,bitmap:globalThis.createImageBitmap}
  globalThis.document={createElement:canvas}
  globalThis.createImageBitmap=async blob=>{
    const {value,side}=pictures.get(new TextDecoder().decode((await blob.arrayBuffer()).slice(8)))
    return {width:side,height:side,close(){},at(x,y){
      const v=typeof value==='function'?value(x,y):value
      return Array.isArray(v)?v:[v,v,v,255]
    }}
  }
  const overrides=createOverrides()
  t.after(()=>{
    overrides.dispose()
    globalThis.document=old.document;globalThis.createImageBitmap=old.bitmap
  })
  overrides.load=maps=>overrides.restore(attach(maps),
    async id=>Uint8Array.from([137,80,78,71,13,10,26,10,...new TextEncoder().encode(id)]))
  return overrides
}
const look=extra=>({shade:'studio',textureOverrides:true,...extra})
const weights=o=>o.uniforms.customSpecular.value.toArray()
const bytes=o=>o.uniforms.customRelief.value.image.data.slice()
const texel=(o,layer,tile,x=3,y=7)=>{
  const {width,height,data}=o.uniforms.customRelief.value.image,i=4*(layer*width*height+width*y+tile*size+x)
  return [...data.subarray(i,i+4)]
}
// Every pixel of one tile in one layer.
const all=(o,layer,tile,want)=>{
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)assert.deepEqual(texel(o,layer,tile,x,y),want)
}

test('Specular is the last texture channel on both tiles',()=>{
  assert.equal(channels.at(-1),'Specular')
  for(const slot of ['mapFaceSpecular','mapBodySpecular'])assert.ok(textureSlots.includes(slot))
})

test('The mask layer holds Specular in its alpha for every mix of maps',async t=>{
  const o=setup(t)
  const normal={mapFaceNormal:90},masks={mapFaceRoughness:40,mapFaceCavity:50,mapFaceOcclusion:60}
  // Specular is read from red only.
  const specular={mapFaceSpecular:[200,10,20,255],mapBodySpecular:70}
  const cases=[
    {label:'Specular',maps:specular,depth:1,rows:[[128,255,255]]},
    {label:'Normal and Specular',maps:{...normal,...specular},depth:2,rows:[[90,90,90],[128,255,255]]},
    {label:'masks and Specular',maps:{...masks,...specular},depth:1,rows:[[40,50,60]]},
    {label:'all',maps:{...normal,...masks,...specular},depth:2,rows:[[90,90,90],[40,50,60]]}
  ]
  for(const {label,maps,depth,rows} of cases){
    await o.load(maps)
    assert.equal(o.uniforms.customRelief.value.image.depth,depth,label)
    assert.equal(o.uniforms.customMaskIndex.value,depth-1,label)
    if(depth===2)assert.deepEqual(texel(o,0,0),[...rows[0],255],label)
    assert.deepEqual(texel(o,depth-1,0),[...rows.at(-1),200],label)
    assert.equal(texel(o,depth-1,1)[3],70,label)
  }
  await o.load(normal)
  assert.equal(o.uniforms.customRelief.value.image.depth,1)
  assert.equal(o.uniforms.customMaskIndex.value,0)
  assert.deepEqual(texel(o,0,0),[90,90,90,255])
  assert.deepEqual(texel(o,0,1),[128,128,255,255])
  o.update(look())
  assert.deepEqual(weights(o),[0,0])
})

test('A larger Specular map sizes the whole sheet',async t=>{
  const o=setup(t)
  await o.load({mapFaceNormal:90,mapFaceSpecular:picture(x=>x,64)})
  const {width,height,depth,data}=o.uniforms.customRelief.value.image
  assert.deepEqual([width,height,depth],[128,64,2])
  assert.deepEqual([...data.subarray(0,4)],[90,90,90,255])
  // The last column of the face tile in the mask layer, at full resolution.
  const i=4*(width*height+63)
  assert.deepEqual([...data.subarray(i,i+4)],[128,255,255,63])
})

test('Without Specular the masks and normals keep their bytes',async t=>{
  const o=setup(t)
  const masks={mapFaceRoughness:40,mapFaceCavity:50,mapFaceOcclusion:60}
  await o.load(masks)
  assert.equal(o.uniforms.customRelief.value.image.depth,1)
  all(o,0,0,[40,50,60,255])
  all(o,0,1,[128,255,255,255])

  await o.load({...masks,mapFaceNormal:[90,100,110,255]})
  assert.equal(o.uniforms.customRelief.value.image.depth,2)
  all(o,0,0,[90,100,110,255])
  all(o,0,1,[128,128,255,255])
  all(o,1,0,[40,50,60,255])
  all(o,1,1,[128,255,255,255])
})

test('A tile without the map and clear pixels stay neutral',async t=>{
  const o=setup(t)
  await o.load({mapFaceSpecular:x=>x<size/2?[0,0,0,0]:30})
  for(let y=0;y<size;y++)for(let x=0;x<size;x++)assert.equal(texel(o,0,0,x,y)[3],x<size/2?128:30)
  all(o,0,1,[128,255,255,128])
  o.update(look())
  assert.deepEqual(weights(o),[1,0])
})

test('The weight follows tile strength, the switch and the shading mode',async t=>{
  const o=setup(t)
  await o.load({mapFaceSpecular:10,mapBodySpecular:20})
  o.update(look({mapBodyStrength:25}))
  assert.deepEqual(weights(o),[1,.25])
  assert.deepEqual(o.uniforms.customFace.value.toArray(),[0,0,0,0])
  o.update(look({textureOverrides:false}))
  assert.deepEqual(weights(o),[0,0])
  o.update(look({shade:'clay'}))
  assert.deepEqual(weights(o),[0,0])
})

test('Specular changes only the mask alpha, and removing it restores the bytes',async t=>{
  const o=setup(t)
  const others=attach({mapFaceNormal:90,mapFaceRoughness:40,mapBodyCavity:50,mapBodyOcclusion:60})
  await o.load(others)
  const before=bytes(o)
  for(let i=3;i<before.length;i+=4)assert.equal(before[i],255)

  await o.load({...others,mapBodySpecular:70})
  const mapped=bytes(o)
  const changed=[...mapped.keys()].filter(i=>mapped[i]!==before[i])
  // The whole mask layer's alpha, mapped tile or not.
  assert.equal(changed.length,2*size*size)
  assert.ok(changed.every(i=>i%4===3&&i>=before.length/2))

  await o.load({...others,mapBodySpecular:80})
  assert.notDeepEqual(bytes(o),mapped)
  assert.equal(texel(o,1,1)[3],80)

  await o.load(others)
  assert.deepEqual(bytes(o),before)
  o.update(look())
  assert.deepEqual(weights(o),[0,0])
})

// applyMakeup has already weighted its own specular by coverage.
const line=fabricGLSL.match(/paint\.specular\+=([^;]*);/)

test('The shader scales skin F0 from none through unchanged to double',()=>{
  const formula=Function('x','weight','coverage','return '+line[1]
    .replaceAll('mapped.specular.x','x').replaceAll('mapped.specular.y','weight').replaceAll('paint.coverage','coverage'))
  for(const x of [0,.5,1,128/255])for(const weight of [0,.25,1])for(const coverage of [0,.5,1])
    assert.ok(Math.abs(formula(x,weight,coverage)-(x-.5)*weight*(1-coverage))<1e-12,[x,weight,coverage].join())
  // Without makeup the specular term is .5, and F0 is twice it.
  for(const [x,scale] of [[0,0],[.5,1],[1,2],[128/255,1]])
    assert.ok(Math.abs(2*(.5+formula(x,1,0))-scale)<=2/255,String(x))
  assert.match(fabricGLSL,/s\.specular=mix\(\.5,/)
  assert.match(fabricGLSL,/MakeupSample\(0\.,0\.,\.5,1\.,rough\)/)
  assert.match(readFileSync(new URL('../../src/studio/fabric.js',import.meta.url),'utf8'),
    /skinLight\.w\*surface\.paint\.specular\*2\./)
  assert.match(overrideGLSL,/c\.specular=vec2\(\.5,mix\(customSpecular\.x,customSpecular\.y,body\)\)/)
  assert.match(overrideGLSL,/if\(flags\.z\+flags\.w\+amount\+c\.specular\.y>0\.\)/)
  assert.match(overrideGLSL,/c\.specular\.x=channels\.a;/)
})

test('The map enters after makeup and before slots and feet, in the viewport only',()=>{
  const order=['MakeupSample paint=applyMakeup(','lipstickFinish(tissue,paint,p);',line[0],
    'materialInstance(tissue,paint);','footSkin(tissue,p,paint.specular,'].map(part=>fabricGLSL.lastIndexOf(part))
  assert.ok(order.every((at,i)=>at>(order[i-1]??-1)),order.join())
  assert.doesNotMatch(readFileSync(new URL('../../src/studio/bake.js',import.meta.url),'utf8'),/paint\.specular/)
})

test('Specular needs no new sampler or varying',()=>{
  const own=overrideGLSL.slice(0,overrideGLSL.indexOf(layerGLSL))
  assert.deepEqual(own.match(/uniform[^;]*sampler\w+ \w+/g),
    ['uniform sampler2D customAlbedo','uniform highp sampler2DArray customRelief'])
  assert.deepEqual(own.match(/varying [^;]*/g),['varying vec2 vTileUV,vNativeUV'])
})
