import test from 'node:test'
import assert from 'node:assert/strict'
import {RGBAFormat} from 'three'
import {lipMapWidth as width,lipMapHeight as height,packLipMap} from '../../src/lips/map.js'
import {makeLipSurface} from '../../src/portrait/lip-relief.js'
import {lipTextures} from '../../src/portrait/vermilion.js'

test('procedural wet line, pigment and fine relief stay registered and return to neutral at both rims',()=>{
  const pixels=makeLipSurface()
  assert.deepEqual(pixels,makeLipSurface())
  assert.equal(pixels.length,4*width*height)
  const half=height/2
  for(const y of [0,half-1,half,height-1]){
    const line=pixels.subarray(4*y*width,4*(y+1)*width)
    assert.ok(line.every((v,i)=>v===(i%4===3?0:128)))
  }
  for(const sign of [-1,1]){
    let wet=0,dry=0,across=0,vertical=0,grooves=0,raised=0
    for(let row=10;row<half-10;row++){
      const y=sign<0?half-row-1:half+row
      for(let x=35;x<width-35;x++){
        const i=4*(y*width+x)
        if(row<35)wet+=pixels[i+3]
        if(row>=85)dry+=pixels[i+3]
        across+=Math.abs(pixels[i+4]-pixels[i])
        vertical+=Math.abs(pixels[i+4*width]-pixels[i])
        if(pixels[i]<95&&pixels[i+1]>145)grooves++
        if(pixels[i]>145&&pixels[i+2]>150)raised++
      }
    }
    assert.ok(wet>0&&dry===0)
    assert.ok(across>vertical)
    assert.ok(grooves>0&&raised>0)
  }
})

test('personal charts take precedence and the old single-channel material survives toggling',t=>{
  const material=lipTextures()
  t.after(material.dispose)
  const base=material.uniform.value
  material.update(null,true)
  const procedural=material.uniform.value
  assert.equal(procedural.format,RGBAFormat)
  material.update(undefined,true)
  assert.equal(material.uniform.value,procedural)
  const chart=packLipMap(new Uint8Array(width*height*4).fill(103),'photo')
  material.update(chart,true)
  const custom=material.uniform.value
  assert.notEqual(custom,procedural)
  assert.ok(custom.image.data.every(v=>v===103))
  material.update(chart,false)
  assert.equal(material.uniform.value,custom)
  material.update(null,true)
  assert.equal(material.uniform.value.image.data,procedural.image.data)
  material.update(null,false)
  assert.equal(material.uniform.value,base)
})
