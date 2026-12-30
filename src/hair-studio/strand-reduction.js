import {N} from './curves.js'
import {fractions} from './strand-spans.js'
import {viewAxes,visibility} from './strand-visibility.js'
import {groups,firstFiber,spatialBend,spanBudget,pixelsPerMetre} from './strand-budget.js'

const {min,max,sqrt,abs,round}=Math
const clamp=t=>max(0,min(1,t))
const fract=t=>t-Math.floor(t)
function smooth(t){
  const f=clamp(t)
  return f*f*(3-2*f)
}

// Reconstruct the same Hermite samples and tapers as sampleFiber. Keep
// sample order along each fiber so that a merged interval can cross knots
// without ever crossing a tip. No draw decision changes a source knot.
export function projectStrands(input,axes,delta){
  const {path,info,shape,roots,choices,spans,finish,skin,surface}=input
  const point=[0,0,0]
  const count=choices.length/N,total=spans+count,scale=pixelsPerMetre
  const [ux,uy,uz,vx,vy,vz,wx,wy,wz]=axes
  const memo=delta?null:input.rest
  if(memo?.px){
    const {px,py,pz,width,arc,pigment,phase,starts}=memo
    const x=new Float32Array(total),y=x.slice(),z=x.slice()
    let extent=0
    for(let i=0;i<total;i++){
      x[i]=(ux*px[i]+uy*py[i]+uz*pz[i])*scale
      y[i]=(vx*px[i]+vy*py[i]+vz*pz[i])*scale
      z[i]=(wx*px[i]+wy*py[i]+wz*pz[i])*scale
      extent=max(extent,abs(x[i]),abs(y[i]))
    }
    return {x,y,z,width,arc,pigment,phase,starts,extent,axes}
  }
  const rest=memo?{px:new Float64Array(total),py:new Float64Array(total),pz:new Float64Array(total)}:null
  const x=new Float32Array(total),y=x.slice(),z=x.slice(),width=x.slice(),arc=x.slice(),pigment=x.slice()
  const phase=new Uint16Array(total),starts=new Uint32Array(count+1)
  let index=0,extent=0
  for(let i=0;i<count;i++){
    const guide=info[i*4],shade=info[i*4+1],len=abs(info[i*4+3])
    const group=fract(guide*.381966+.43),seed=fract(shade*57.31)
    const soft=.12+.325*sqrt(group)+.07*(seed-.5)
    const full=.055+.34*group*group+.068*(seed-.5)
    const taper=max(1e-7,len*(soft+(full-soft)*finish.tipFullness))
    const fade=max(1e-7,min(.021,.082*len))
    const entry=min(.22*len,finish.rootFade*(.83+.34*fract(shade*13.17)))
    const strength=(info[i*4+3]<0?(finish.useTaper?1.52:.15):1)*(.74+.52*fract(17.59*shade))
    const diameter=roots[roots.length/2+guide]*2*finish.radius*scale
    const root=roots[guide],feather=max(.001,finish.rootFeather)
    starts[i]=index
    for(let j=0;j<N-1;j++){
      const p=i*N+j,a=p*4,b=a+4,prev=j?a-4:a,next=j===N-2?b:b+4
      const dx=path[b]-path[a],dy=path[b+1]-path[a+1],dz=path[b+2]-path[a+2],ab=path[b+3]-path[a+3]
      const lx=path[b]-path[prev],ly=path[b+1]-path[prev+1],lz=path[b+2]-path[prev+2]
      const rx=path[next]-path[a],ry=path[next+1]-path[a+1],rz=path[next+2]-path[a+2]
      const left=ab/(sqrt(lx*lx+ly*ly+lz*lz)||1),right=ab/(sqrt(rx*rx+ry*ry+rz*rz)||1)
      const ax=lx*left-dx,ay=ly*left-dy,az=lz*left-dz
      const bx=dx-rx*right-ax,by=dy-ry*right-ay,bz=dz-rz*right-az
      let mask=choices[p]|(j===N-2?1<<fractions:0)
      while(mask){
        const k=31-Math.clz32(mask&-mask),t=k/fractions,f=t*(1-t)
        mask&=mask-1
        let px=path[a]+t*dx+f*(ax+t*bx)
        let py=path[a+1]+t*dy+f*(ay+t*by)
        let pz=path[a+2]+t*dz+f*(az+t*bz)
        if(delta){
          const time=shape?shape[p*2]+t*(shape[p*2+2]-shape[p*2]):j+t
          const q=min(N-2,time|0),s=time-q,id=(guide*N+q)*4
          px+=delta[id]+s*(delta[id+4]-delta[id])
          py+=delta[id+1]+s*(delta[id+5]-delta[id+1])
          pz+=delta[id+2]+s*(delta[id+6]-delta[id+2])
        }
        const distance=path[a+3]+t*ab,remaining=len-distance
        const profile=shape?shape[p*2+1]+t*(shape[p*2+3]-shape[p*2+1]):1
        const radius=strength*profile*(.05+.95*smooth(remaining/taper))
        // Visibility must see the same displaced hair as outsideSkin().
        // Otherwise the jaw hides samples that the shader pushes into
        // open air between the neck and the hanging lengths.
        if(j+t>0&&skin){
          point[0]=px;point[1]=py;point[2]=pz
          if(py<=1.53)surface?.project(point,0,.006,.006)
          const margin=.00055+.00225*smooth((j+t)/4)
          skin.project(point,0,margin*(finish.useTaper?min(1,radius):1))
          px=point[0];py=point[1];pz=point[2]
        }
        py-=1.51;pz-=.01
        if(rest){rest.px[index]=px;rest.py[index]=py;rest.pz[index]=pz}
        x[index]=(ux*px+uy*py+uz*pz)*scale
        y[index]=(vx*px+vy*py+vz*pz)*scale
        z[index]=(wx*px+wy*py+wz*pz)*scale
        extent=max(extent,abs(x[index]),abs(y[index]))
        const alpha=smooth(remaining/fade)*(entry>0?.03+.97*smooth(distance/entry):1)
        width[index]=diameter*radius*alpha
        phase[index]=j*fractions+k
        arc[index]=distance*scale
        pigment[index]=smooth(.5+(distance-root)/feather)
        index++
      }
    }
  }
  if(index!==total)throw Error('Invalid strand subdivision count')
  starts[count]=index
  if(rest)Object.assign(memo,rest,{width,arc,pigment,phase,starts})
  return {x,y,z,width,arc,pigment,phase,starts,extent,axes}
}

// Fit a signed lateral curve with zero displacement at both ends. Two
// regularized least-squares coefficients preserve arches and S bends.
function fitBend(x,y,lo,hi){
  if(hi===lo+1)return 0
  const dx=x[hi]-x[lo],dy=y[hi]-y[lo],length=sqrt(dx*dx+dy*dy)
  if(length<1.5)return 0
  const nx=dy/length,ny=-dx/length
  let aa=.012,ab=0,bb=.12,ar=0,br=0
  for(let j=lo+1;j<hi;j++){
    const u=x[j]-x[lo],v=y[j]-y[lo],t=(u*dx+v*dy)/(length*length)
    if(t<=0||t>=1)continue
    const a=4*t*(1-t),b=(2*t-1)*a,r=u*nx+v*ny
    aa+=a*a;ab+=a*b;bb+=b*b;ar+=a*r;br+=b*r
  }
  const det=aa*bb-ab*ab,m=(bb*ar-ab*br)/det,n=(aa*br-ab*ar)/det
  const gain=min(1,min(3.5,length*.23)/(abs(m)+.385*abs(n)||1))
  const pack=v=>round(max(-1,min(1,v*gain/8))*32767)&65535
  return pack(m)|(pack(n)<<16)
}

// While the head turns, reproject a 3D arch instead of dragging the last
// screen-space correction around the head. A single vector fits in a word.
function fitArch(x,y,z,lo,hi){
  if(hi===lo+1)return 0
  const dx=x[hi]-x[lo],dy=y[hi]-y[lo],dz=z[hi]-z[lo],square=dx*dx+dy*dy+dz*dz
  if(square<2.25)return 0
  let a=0,b=0,c=0,denom=.012
  for(let j=lo+1;j<hi;j++){
    const u=x[j]-x[lo],v=y[j]-y[lo],w=z[j]-z[lo],t=(u*dx+v*dy+w*dz)/square
    if(t<=0||t>=1)continue
    const k=4*t*(1-t)
    a+=k*(u-dx*t);b+=k*(v-dy*t);c+=k*(w-dz*t)
    denom+=k*k
  }
  const factor=511/4*min(1/denom,min(3.5,sqrt(square)*.23)/(sqrt(a*a+b*b+c*c)||1))
  return (round(a*factor)<<20)|((round(b*factor)&1023)<<10)|(round(c*factor)&1023)
}

// Allocate the next subdivision where losing it would be most visible.
// Stop at a parent's score so the selected cuts always form a valid tree.
export function reduceStrands(samples,weights,budget,{threshold=.047,guard=0,bias=.74,spatial=false}={}){
  const {x,y,z,width,arc,pigment,phase,starts,axes}=samples
  const costs=new Float32Array(x.length),runs=[]
  let required=0
  function split(lo,hi,parent){
    if(hi<=lo+1)return
    const dx=x[hi]-x[lo],dy=y[hi]-y[lo],dz=z[hi]-z[lo],length=arc[hi]-arc[lo]
    const da=pigment[hi]-pigment[lo],dw=width[hi]-width[lo]
    const inverse=1/(dx*dx+dy*dy+(spatial?dz*dz:0)+.00001),denom=1/(length||1)
    let best=-1,at=lo+1
    for(let j=lo+1;j<hi;j++){
      const px=x[j]-x[lo],py=y[j]-y[lo],t=clamp((px*dx+py*dy+(spatial?(z[j]-z[lo])*dz:0))*inverse)
      const u=px-dx*t,v=py-dy*t,w=z[j]-z[lo]-dz*t
      const distance=sqrt(u*u+v*v+(spatial?1:.003)*w*w)
      const feature=1.45*abs(pigment[j]-pigment[lo]-da*t)+2.2*abs(width[j]-width[lo]-dw*t)
      const f=(arc[j]-arc[lo])*denom,spacing=.84*(.00012*length*length+.007*length)*4*f*(1-f)
      const lift=1+.37*clamp((y[j]-156)/140)
      const cost=(distance+feature+spacing)*Math.pow(.001+max(weights[j-1],weights[j]),bias)*lift
      if(cost>best){best=cost;at=j}
    }
    // The packed start has a 4-bit phase and a 6-bit length in twelfths.
    if(phase[hi]-phase[lo]>63){best=1e9;required++}
    costs[at]=min(parent*.99999,best)
    split(lo,at,costs[at])
    split(at,hi,costs[at])
  }
  const ranges=new Uint32Array(groups+1)
  for(let bucket=0;bucket<groups;bucket++){
    ranges[bucket]=runs.length
    // Interleave distant follicles so a handoff doesn't sweep a seam
    // across the visible silhouette, even on root-sorted imports.
    for(let i=firstFiber(bucket);i<starts.length-1;i+=groups)addRuns(i)
  }
  ranges[groups]=runs.length
  function addRuns(i){
    const start=starts[i],end=starts[i+1]-1
    let a=-1,b=-1
    for(let j=start;j<end;j++){
      if(weights[j]<threshold)continue
      const left=max(start,j-guard)
      if(a>=0&&b+1<left){runs.push(i,a,b);a=-1}
      if(a<0)a=left
      b=min(end,j+1+guard)
    }
    if(a>=0)runs.push(i,a,b)
  }
  for(let i=0;i<runs.length;i+=3)split(runs[i+1],runs[i+2],Infinity)
  const quota=budget-runs.length/3
  if(!runs.length||quota<required)return null
  const sorted=new Float32Array(costs.length)
  let count=0
  for(let i=0;i<costs.length;i++)if(costs[i]>0)sorted[count++]=costs[i]
  const prices=sorted.subarray(0,count)
  const cut=quota?count?select(prices,max(0,count-quota)):0:Infinity
  let ties=quota
  for(let i=0;i<count;i++)if(prices[i]>cut)ties--
  const words=new Uint32Array(budget*2),centers=new Float32Array(budget*3)
  let size=0,t=0
  for(let bucket=0;bucket<groups;bucket++){
    ranges[bucket]=size
    for(;t<ranges[bucket+1];t+=3)emit(t)
  }
  ranges[groups]=size
  return {words:words.subarray(0,size*2),centers:centers.subarray(0,size*3),ranges}
  function emit(t){
    const i=runs[t],a=runs[t+1],b=runs[t+2]
    let left=a
    for(let j=a+1;j<=b;j++){
      if(j!==b&&(costs[j]<cut||costs[j]===cut&&ties--<=0))continue
      const q=phase[left],p=i*N+(q/fractions|0),steps=phase[j]-q
      if(steps>63||steps<=0||size>=budget)throw Error('Invalid reduced strand interval')
      words[size*2]=(spatial?spatialBend:0)|(p<<10)|((q%fractions)<<6)|steps
      words[size*2+1]=spatial?fitArch(x,y,z,left,j):fitBend(x,y,left,j)
      // Actual midpoint of both curved endpoints, expressed relative to
      // the scalp in local space. Only guide and contact motion is live.
      const u=(x[left]+x[j])/(2*pixelsPerMetre),v=(y[left]+y[j])/(2*pixelsPerMetre)
      const w=(z[left]+z[j])/(2*pixelsPerMetre)
      centers[3*size]=axes[0]*u+axes[3]*v+axes[6]*w
      centers[3*size+1]=axes[1]*u+axes[4]*v+axes[7]*w-.1
      centers[3*size+2]=axes[2]*u+axes[5]*v+axes[8]*w
      size++
      left=j
    }
  }
}

function select(a,k){
  let lo=0,hi=a.length-1
  while(lo<hi){
    const x=a[lo],y=a[(lo+hi)>>1],z=a[hi]
    const pivot=x<y?(y<z?y:x<z?z:x):(x<z?x:y<z?z:y)
    let lt=lo,gt=hi,i=lo
    while(i<=gt){
      const v=a[i]
      if(v<pivot){a[i]=a[lt];a[lt++]=v;i++}
      else if(v>pivot){a[i]=a[gt];a[gt--]=v}
      else i++
    }
    if(k<lt)hi=lt-1
    else if(k>gt)lo=gt+1
    else return pivot
  }
  return a[k]
}

export function portraitSpans(input,direction,scale=1){
  const axes=viewAxes(direction),samples=projectStrands(input,axes)
  const weights=visibility(samples,input.body,axes,1.3/Math.sqrt(scale))
  const portrait=reduceStrands(samples,weights,spanBudget(scale,false))
  return {samples,weights,portrait,scale}
}

// Preserve newly exposed ends and the opposite side of a moving lock.
// Only the visibility changes here. Positions always follow the live rig.
export function includeView(input,weights,axes,delta,scale=1){
  const extra=visibility(projectStrands(input,axes,delta),input.body,axes,2.5/Math.sqrt(scale))
  for(let j=0;j<weights.length;j++)weights[j]=max(weights[j],.72*extra[j])
}

export function movingSpans({samples,weights,scale=1}){
  return reduceStrands(samples,weights,spanBudget(scale,true),{threshold:.063,bias:.83})
}
