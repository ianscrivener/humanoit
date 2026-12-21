import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,Mesh} from 'three'
import {bakeFaceGroom} from '../../src/studio/fiber-maps.js'

// Two millimetres of flat skin with a shared diagonal. The face occupies
// the left half of packed UV0. The top row of the exported tile has V=1.
const side=2,reach=1
const body={baseIndex:[0,1,2,3],indices:[0,1,2,0,2,3],tileUV:[0,0,.5,0,.5,1,0,1]}
const geometry={
  index:{array:body.indices},
  attributes:{uv:{array:body.tileUV},position:{array:[0,0,0,.002,0,0,.002,.002,0,0,.002,0]}}
}

// Each point is [x,y,z,diameter] in mm.
// A blunt cut retains the shaft diameter through the final rounded cap.
const cases={
  thin:[[[.21,.77,0,.016],[1.72,.77,.12,.016]]],
  tapered:[[[.31,.41,0,.092],[.85,.68,.17,.065],[1.74,1.52,.31,.008]]],
  blunt:[[[.79,.82,0,.11],[.95,.92,.1,.11],[1.07,.96,.18,.11]]],
  crossing:[
    [[.32,.54,0,.073],[1.68,1.36,.19,.062]],
    [[.58,1.43,0,.081],[1.36,.32,.56,.081]]
  ],
  upright:[[[1,1,0,.078],[1,1,.22,.078],[1,1,.44,.078]]],
  tilted:[[[.77,1.19,0,.062],[.778,1.185,.24,.062]]],
  grazing:[[[.2,.7,0,.1],[.2,.7,1,.1],[1.75,.7,1.05,.1]]]
}

function bake(curves,size){
  const face=new Group()
  for(const [id,curve] of curves.entries()){
    const x=curve[0][0]/side,y=curve[0][1]/side
    const root=x>=y?{id,j:0,k:3,l:6,u:x-y,v:y}:{id,j:0,k:6,l:9,u:x,v:y-x}
    const mesh=new Mesh()
    mesh.userData.faceFibers={
      layer:'brows',roots:[root],segments:curve.length-1,
      points:Float32Array.from(curve.flatMap(([x,y,z])=>[x,y,z]),mm=>mm/1000),
      widths:Float32Array.from(curve,p=>p[3]/1000)
    }
    face.add(mesh)
  }
  const figure={body,portrait:{group:new Group(),face}}
  const look={faceFidelity:true,fiberOutput:'bake',fiberBakeMode:'both',fiberBakeReachMm:reach,fiberBakePadding:0}
  const {atlas,descriptor}=bakeFaceGroom({figure,look},geometry,size)
  assert.deepEqual(descriptor.warnings,[])
  const actual=new Float32Array(size**2)
  atlas.each((tile,i,x,y)=>{actual[y*size+x]=tile.coverage[i]})
  return actual
}

// Squared distance to the finite normal ray minus squared radius is
// a*t² - 2*b*t + c. A nonpositive minimum over [0,1] means a hit.
// Fixtures put a vertex at the reach boundary so the axial distance
// to the ray is linear along each segment, even for grazing hairs.
function segment([x,y,z,d],[X,Y,Z,D]){
  assert.ok(z>=0&&Z>=0&&(z-reach)*(Z-reach)>=0)
  const h0=Math.max(0,z-reach),dh=Math.max(0,Z-reach)-h0
  const dx=X-x,dy=Y-y,dr=(D-d)/2,a=dx*dx+dy*dy+dh*dh-dr*dr
  return (u,v,pad=0)=>{
    const h=u-x,k=v-y,r=d/2+pad
    const b=h*dx+k*dy-h0*dh+r*dr,c=h*h+k*k+h0*h0-r*r
    if(c<=0||a-2*b+c<=0)return true
    return b>0&&b<a&&a*c<=b*b
  }
}

function reference(curves,size){
  // A Fibonacci lattice avoids horizontal and vertical aliasing from a
  // regular grid. Both axes sample every bin once, at its midpoint.
  const rays=46368,step=28657,pitch=side/size
  const hits=curves.flatMap(curve=>curve.slice(1).map((point,i)=>segment(curve[i],point)))
  const result=new Float64Array(size**2)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const cx=(x+.5)*pitch,cy=side-(y+.5)*pitch
    // A pixel is empty if even a half-diagonal expansion misses its center.
    const candidates=hits.filter(hit=>hit(cx,cy,pitch*Math.SQRT1_2))
    if(!candidates.length)continue
    let count=0
    for(let i=0;i<rays;i++){
      const j=i*step%rays
      const u=(x+(i+.5)/rays)*pitch,v=side-(y+(j+.5)/rays)*pitch
      for(const hit of candidates)if(hit(u,v)){count++;break}
    }
    result[y*size+x]=count/rays
  }
  return result
}

test('facial hair bake matches normal-ray union coverage across texel shifts and atlas densities',t=>{
  for(const [name,fixture] of Object.entries(cases)){
    let worstMean=0,worstArea=0,peak=0,location=name
    for(const size of [16,32])for(const [dx,dy] of [[0,0],[.17,.29],[.5,.5],[.81,.93]]){
      const curves=fixture.map(curve=>curve.map(([x,y,z,d])=>[x+dx*side/size,y+dy*side/size,z,d]))
      const expected=reference(curves,size),actual=bake(curves,size)
      let occupied=0,error=0,area=0,projected=0
      const label=name+' at '+size+' px, offset '+[dx,dy]
      for(let i=0;i<expected.length;i++){
        assert.ok(actual[i]>=0&&actual[i]<=1,label)
        if(expected[i])occupied++
        const delta=Math.abs(actual[i]-expected[i])
        if(delta>peak){peak=delta;location=label+' pixel '+[i%size,Math.floor(i/size)]}
        error+=delta
        area+=expected[i]
        projected+=actual[i]
      }
      // False positives count toward error without diluting the denominator.
      assert.ok(occupied>0,label)
      worstMean=Math.max(worstMean,error/occupied)
      worstArea=Math.max(worstArea,Math.abs(projected/area-1))
      assert.ok(error/occupied<.02,label+' mean error '+error/occupied)
      assert.ok(Math.abs(projected/area-1)<.02,label+' area ratio '+projected/area)
    }
    t.diagnostic(location+' peak '+(100*peak).toFixed(3)+' pp, worst mean '+(100*worstMean).toFixed(3)+
      ' pp, worst relative area error '+(100*worstArea).toFixed(3)+'%')
    assert.ok(peak<.02,location+' error '+peak)
  }
})
