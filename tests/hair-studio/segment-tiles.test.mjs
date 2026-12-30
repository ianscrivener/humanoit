import test from 'node:test'
import assert from 'node:assert/strict'
import {N,stride} from '../../src/hair-studio/curves.js'
import {cutSweep} from '../../src/hair-studio/brush.js'
import {hairLayer,pickLocks,lockSweep} from '../../src/hair-studio/lock-picker.js'
import {crossings,segmentTiles} from '../../src/hair-studio/scissors.js'

function random(seed){
  return ()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648
}

function scene(seed,perspective){
  const r=random(seed),count=300,w=420,h=330
  const points=new Float32Array(count*stride),ids=new Uint16Array(count),zones=[],times=new Float32Array(count*N)
  for(let i=0;i<count;i++){
    ids[i]=i%97;zones[i%97]=1+i%3
    let x=r()*w*1.2-.1*w,y=r()*h*.4,z=1+r()
    for(let j=0;j<N;j++){
      const k=i*stride+3*j
      points[k]=x;points[k+1]=y;points[k+2]=z
      times[i*N+j]=j*(1+.1*Math.sin(i))
      x+=(r()-.5)*24;y+=r()*14;z+=(r()-.5)*.08
      if(perspective&&r()<.01)z=-z
    }
  }
  if(perspective)points[stride*5+7]=Infinity
  const depth=(x,y)=>(Math.sin(x*.05)+Math.cos(y*.07))*.6+1.8
  const base={},view={points,w,h,perspective,depth,base,zones,fibers:{ids,out:points,times}}
  return [view,{...view,tiles:segmentTiles(points,w,h,perspective)}]
}

function strokes(seed){
  const r=random(seed),list=[]
  let x=r()*420,y=r()*330
  for(let i=0;i<30;i++){
    x+=(r()-.5)*60;y+=(r()-.5)*60
    list.push({x,y})
  }
  return list
}

const plain=hits=>JSON.stringify([...hits])

for(const perspective of [false,true])test('the screen tile index matches every full scan '+(perspective?'in perspective':'orthographically'),()=>{
  for(let seed=1;seed<4;seed++){
    const [full,indexed]=scene(seed,perspective),path=strokes(seed+10),start=path[0]
    const a=hairLayer(full,true),b=hairLayer(indexed,true)
    for(const {x,y} of path){
      a.cover(x-40,y-40,x+40,y+40);b.cover(x-40,y-40,x+40,y+40)
      for(let v=0;v<330;v+=3)for(let u=0;u<420;u+=5)assert.equal(a(u,v,-1),b(u,v,-1))
    }
    const ui={size:36,strength:80,brushDepth:400}
    for(const zone of [0,2]){
      const first=lockSweep(full,start,{...ui,zone}),second=lockSweep(indexed,start,{...ui,zone})
      const cutA=cutSweep(full,start,22,zone,.5),cutB=cutSweep(indexed,start,22,zone,.5)
      for(const end of path){
        assert.deepEqual(pickLocks(full,end,{...ui,zone},start),pickLocks(indexed,end,{...ui,zone},start))
        assert.equal(plain(first(end)),plain(second(end)))
        assert.equal(plain(cutA(end)),plain(cutB(end)))
        assert.equal(plain(crossings(full,start,end,zone,.4)),plain(crossings(indexed,start,end,zone,.4)))
      }
    }
  }
})

test('a wide query falls back to the full scan',()=>{
  const [,indexed]=scene(9,false)
  assert.equal(indexed.tiles.segments(0,0,420,330),null)
  assert.equal(indexed.tiles.segments(NaN,0,10,10),null)
  const list=indexed.tiles.segments(10,10,40,40)
  assert.ok(list.length>0&&list.every((k,i)=>k%N&&(!i||list[i-1]<k)))
})
