import assert from 'node:assert/strict'
import test from 'node:test'
import {browDensity} from '../../scripts/fit/facial-hair/brows/density.mjs'

// A pair of synthetic arcs with an asymmetric gap, shadow only on screen
// left, and a dark edge with an untrustworthy red stroke drawn over it.
// No real image, geometry or landmark data.
function pair({guideShift=0,scale=1,ink=true,texture=true,shadow=.55}={}){
  function draw(marked){
    const ratio=marked?scale:1
    const width=Math.round(560*ratio),height=Math.round(420*ratio)
    const data=new Uint8ClampedArray(4*width*height)
    const points=Array.from({length:468},()=>[280*ratio,200*ratio])
    const set=(i,x,y)=>points[i]=[x*ratio,y*ratio]
    for(const [i,u,v] of [[33,120,188],[133,215,188],[362,345,188],[263,440,188],
      [1,280,240],[98,237,242],[327,323,242],[61,200,305],[291,360,305],[152,280,372]])set(i,u,v)
    const heightAt=x=>117+.0015*(x-165)**2
    for(const [side,upper,lower] of [[0,[107,66,105,63,70],[55,65,52,53,46]],
      [1,[336,296,334,293,300],[285,295,282,283,276]]]){
      for(let i=0;i<upper.length;i++){
        const u=235-i*37,x=side?560-u:u
        set(upper[i],x,heightAt(u)-12);set(lower[i],x,heightAt(u)+12)
      }
    }
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const px=(x+.5)/ratio,py=(y+.5)/ratio,u=Math.min(px,560-px)
      const v=py-heightAt(u)
      const t=marked?v-guideShift:v
      const side=px>280
      const strip=u>78&&u<232&&Math.abs(t)<14
      const gap=side&&u>134&&u<178
      const strand=strip&&!gap&&Math.cos(1.55*t)>.38
      const crease=Math.abs(v-32)<.85&&u>112&&u<156
      const pupil=Math.hypot(u-178,py-188)<13
      const surface=(side?1:shadow)*(1-.26*Math.exp(-((v-30)**2)/160))
      const luma=(pupil?54:texture&&strand?82:201)*surface
      const rgb=marked&&ink&&(strand||crease)?[255,0,0]:[luma*1.14,luma,luma*.86]
      const k=4*(x+y*width)
      data[k]=rgb[0];data[k+1]=rgb[1];data[k+2]=rgb[2];data[k+3]=255
    }
    return {width,height,points,data}
  }
  return [draw(false),draw(true)]
}

function mean(data,x,y,w=16,h=10){
  let sum=0
  for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++)sum+=data[i+560*j]
  return sum/(w*h)
}

test('registered guide follows a scaled annotation, retains an asymmetric gap and discounts smooth shadow',()=>{
  const [photo,guide]=pair({scale:1.5})
  const {report,density,confidence,veto,flow}=browDensity(photo,guide)
  assert.equal(report.width,560)
  assert.equal(report.height,420)
  assert.ok(Math.abs(report.registration.scale-1.5)<1e-10)
  assert.ok(report.registration.medianPx<1e-5)
  assert.ok(report.registration.eyes.every(e=>e.correlation>.95))
  const bright=mean(density,365,113),dim=mean(density,179,113)
  assert.ok(bright>120&&dim>120)
  assert.ok(Math.abs(bright-dim)<35)
  assert.ok(mean(density,145,113)>120)
  assert.ok(mean(density,395,113)<5)
  assert.ok(mean(confidence,395,113)>220)
  assert.ok(mean(density,125,146)<5)
  assert.ok(mean(veto,125,146)>10)
  assert.ok(mean(confidence,125,146)<165)
  assert.ok(mean(density,170,183)===0)
  let trusted=0
  for(let i=0;i<density.length;i++){
    if(density[i]>8)assert.ok(veto[i]>5)
    if(!flow[4*i+2])continue
    assert.ok(density[i]>0)
    const dx=flow[4*i]-128,dy=flow[4*i+1]-128
    assert.ok(Math.abs(Math.hypot(dx,dy)-127)<.8)
    if(flow[4*i+2]>160){
      trusted++
      assert.ok((i%560<280?-dx:dx)>92)
    }
  }
  assert.ok(trusted>750)
})
test('red markup cannot create hair from smooth shading, or shift it onto nearby skin',()=>{
  for(const options of [{texture:false},{ink:false},{guideShift:-35}])
    assert.throws(()=>browDensity(...pair(options)),/Unreliable eyebrow|Insufficient matching/)
})
test('misregistered features, changed eye pixels, transparent and absent faces fail closed',()=>{
  const [photo,guide]=pair()
  const p=guide.points[61]
  guide.points[61]=[p[0]-40,p[1]]
  assert.throws(()=>browDensity(photo,guide),/moved facial/)
  guide.points[61]=p
  guide.data.fill(0)
  assert.throws(()=>browDensity(photo,guide),/eyes differ/)
  guide.data.fill(255)
  assert.throws(()=>browDensity(photo,guide),/eyes differ/)
  guide.points=[]
  assert.throws(()=>browDensity(photo,guide),/forward-facing/)
})

test('the output follows the rolled source, independently of the annotation camera',()=>{
  const [photo,guide]=pair()
  const theta=Math.PI/10,c=Math.cos(theta),s=Math.sin(theta)
  const rotate=([x,y])=>[280+c*(x-280)-s*(y-210),210+s*(x-280)+c*(y-210)]
  const {width,height}=photo,data=new Uint8ClampedArray(photo.data.length)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const a=x+.5-280,b=y+.5-210
    const u=Math.floor(280+c*a+s*b),v=Math.floor(210-s*a+c*b)
    if(u<0||v<0||u>=width||v>=height)continue
    const k=4*(u+v*width)
    data.set(photo.data.subarray(k,k+4),4*(x+y*width))
  }
  const source={...photo,data,points:photo.points.map(rotate)}
  const {flow,report}=browDensity(source,guide)
  assert.ok(Math.abs(report.registration.rotationDegrees+18)<1e-6)
  const [x,y]=rotate([175,117]).map(Math.floor)
  let dx=0,dy=0,weight=0
  for(let j=y-5;j<=y+5;j++)for(let i=x-6;i<=x+6;i++){
    const k=4*(i+j*width)
    weight+=flow[k+2]
    dx+=(flow[k]-128)*flow[k+2]
    dy+=(flow[k+1]-128)*flow[k+2]
  }
  assert.ok(weight>5000&&dx<0)
  assert.ok(Math.abs(Math.atan2(-dy,-dx)-theta)<.12)
})
