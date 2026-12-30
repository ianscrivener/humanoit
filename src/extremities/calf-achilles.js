import {Vector3} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {pairedFaces} from './calf-surface.js'
import {raster} from './calf-layers.js'

// The free tendon is a cord, not another muscle belly. Its proximal
// sheet spreads over soleus up to the gastrocnemius junction. Build it
// last, between the posed posterior surfaces and the actual heel skin.
// The transported atlas remains the path guide, never the contact mesh.
const rows=81,cols=20,stride=cols+1,plane=rows*stride
const grid=()=>new Float32Array(plane)
const line=()=>new Float32Array(rows)
const mix=(a,b,t)=>a+(b-a)*t

export function achillesSurface(bindings,right,rest,map,faces){
  const find=id=>bindings.find(b=>b.part.id===id)
  const heel=find('calcaneus'),tendon=find('achilles')
  const heads=['medial','lateral'].map(id=>find(id)?.shell?.output)
  const soleus=find('soleus')?.shell?.output
  if(!heel||!tendon||!soleus||!heads.every(Boolean))return
  const solids=[heel.part,soleus,find('talus')?.part,find('tibia')?.part].filter(Boolean)
  const {part}=tendon
  const positions=new Float32Array(6*plane),uv=new Float32Array(4*plane)
  const output={...part,positions,uv,indices:pairedFaces(right,rows-1,cols)}
  const deep=grid(),skin=grid(),center=grid(),thickness=grid(),belly=grid()
  const chart={left:line(),dx:line()},path=line(),weight=line()
  const q=new Vector3()
  let scratch=new Float32Array(Math.max(...solids.map(p=>p.positions.length)))
  for(let i=0;i<plane;i++){
    const u=i%stride/cols,v=Math.floor(i/stride)/(rows-1)
    uv[2*i]=.18+.64*u;uv[2*i+1]=.03+.94*v
    uv[2*(i+plane)]=u;uv[2*(i+plane)+1]=v
  }
  // A fixed landmark on the seated calcaneus: changing ankle pitch
  // must not switch to a different point on the rolling heel.
  let pole=0,best=-Infinity
  for(let i=0;i<heel.bind.length;i+=3){
    q.fromArray(heel.bind,i).sub(rest.ankle)
    const d=-q.dot(rest.front)-.25*Math.abs(q.dot(rest.out))
    if(d>best){best=d;pole=i}
  }
  function update(space,p){
    const {out,up,ankle,front,length}=space
    q.fromArray(heel.part.positions,pole).sub(ankle)
    const y0=q.dot(up),heelX=q.dot(out),z0=-q.dot(front)
    let stop=.46*length
    for(const h of heads)for(let k=0;k<h.positions.length;k+=3){
      q.fromArray(h.positions,k).sub(ankle)
      stop=Math.min(stop,q.dot(up))
    }
    const dy=Math.max(.02,stop-y0-.00055)/(rows-1)
    // The sheet must fit the narrower, deeper muscle even if the knee
    // is folded and the junction has travelled towards the ankle.
    let left=Infinity,right=-Infinity
    for(let k=0;k<soleus.positions.length;k+=3){
      q.fromArray(soleus.positions,k).sub(ankle)
      if(Math.abs(q.dot(up)-(stop-5*dy))>3*dy)continue
      const x=q.dot(out)
      left=Math.min(left,x);right=Math.max(right,x)
    }
    const half=right>left?Math.min(length*.049,.34*(right-left)):length*.035
    const axis=right>left?clamp((right+left)*.5,-.009,.009):0
    // Follow the moving guide in the free span. Average within each
    // section to discard any folds in the original triangle connectivity.
    path.fill(0);weight.fill(0)
    const guide=part.positions
    for(let i=0;i<guide.length;i+=3){
      q.fromArray(guide,i).sub(ankle)
      const y=Math.round((q.dot(up)-y0)/dy)
      for(let j=Math.max(0,y-3);j<=Math.min(rows-1,y+3);j++){
        const w=4-Math.abs(j-y)
        path[j]-=w*q.dot(front);weight[j]+=w
      }
    }
    for(let j=0;j<rows;j++){
      const t=j/(rows-1),fan=smooth(.39,.98,t),seat=smooth(.34,0,t)
      const x=heelX*seat+axis*fan
      const radius=mix(length*(.014+.007*seat),half,fan)*(1-.55*smooth(.93,1,t))
      chart.left[j]=x-radius;chart.dx[j]=2*radius/cols
      path[j]=mix(weight[j]?path[j]/weight[j]:.081*length,z0+.002,seat)
    }
    if(p.length>scratch.length)scratch=new Float32Array(p.length)
    function project(a,k){
      q.fromArray(a,k).sub(ankle)
      scratch[k]=q.dot(out);scratch[k+1]=(q.dot(up)-y0)/dy;scratch[k+2]=-q.dot(front)
    }
    skin.fill(-Infinity);deep.fill(-Infinity);belly.fill(-Infinity)
    for(const i of map)project(p,3*i)
    raster(scratch,faces,skin,null,stride,rows,chart)
    for(const {positions:a,indices} of solids){
      for(let k=0;k<a.length;k+=3)project(a,k)
      raster(scratch,indices,a===soleus.positions?belly:deep,null,stride,rows,chart)
    }
    // At a low or high soleus junction its end cap can fall between two
    // cord stations. Bridge that edge before smoothing or a triangle can
    // cut the muscle even when both endpoints are clear.
    for(let j=0;j<rows;j++){
      const t=j/(rows-1),fan=smooth(.5,.97,t)
      for(let k=0;k<=cols;k++){
        const i=j*stride+k,u=k*2/cols-1
        const arc=Math.sqrt(1-.99*u*u)
        let lip=-Infinity
        for(let y=Math.max(0,j-1);y<=Math.min(rows-1,j+1);y++)
          for(let x=Math.max(0,k-1);x<=Math.min(cols,k+1);x++)lip=Math.max(lip,belly[y*stride+x])
        deep[i]=Math.max(deep[i],lip+.00035)+.00045+.00038*fan
        if(j===0)deep[i]=Math.max(deep[i],z0+.00045-.001*u*u)
        skin[i]=Number.isFinite(skin[i])?skin[i]-.0012:path[j]+.004
        const w=Math.min(.5*(skin[i]-deep[i]),(.0029-.00225*fan)*arc)
        thickness[i]=Math.max(.0001,w)
        const z=path[j]-.0017*u*u
        center[i]=clamp(z,deep[i]+thickness[i],skin[i]-thickness[i])
      }
    }
    // Tension bridges holes between bone and muscle instead of tracing
    // their sharp edges. Enforce unilateral contact after every sweep.
    for(let pass=0;pass<24;pass++){
      for(let l=0;l<plane;l++){
        const i=pass%2?plane-1-l:l,j=Math.floor(i/stride),k=i%stride
        const a=j?center[i-stride]:center[i],b=j<rows-1?center[i+stride]:center[i]
        const c=k?center[i-1]:center[i],d=k<cols?center[i+1]:center[i]
        const z=.4*(a+b)+.1*(c+d)
        const lo=deep[i]+thickness[i],hi=skin[i]-thickness[i]
        const attach=.68*smooth(.82,1,j/(rows-1))
        const goal=j===0?lo:Number.isFinite(lo)?mix(z,lo,attach):z
        center[i]=Math.max(lo,Math.min(hi,goal))
      }
    }
    let floor=Infinity,gap=Infinity
    for(let i=0;i<plane;i++){
      const j=Math.floor(i/stride),x=chart.left[j]+chart.dx[j]*(i%stride)
      gap=Math.min(gap,skin[i]+.0012-center[i]-thickness[i])
      for(let h=0;h<2;h++){
        const z=center[i]+(h?1:-1)*thickness[i]
        q.copy(ankle).addScaledVector(up,y0+j*dy).addScaledVector(out,x).addScaledVector(front,-z)
        q.toArray(positions,3*(i+h*plane))
        floor=Math.min(floor,q.y)
      }
    }
    output.ground=1000*floor;output.thickness=1000*gap
    output.activation=part.activation;output.support=part.support
  }
  return {output,update}
}
