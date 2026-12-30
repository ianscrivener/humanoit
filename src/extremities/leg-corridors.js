import {Vector3} from 'three'
import {raster} from './calf-layers.js'
import {coverTransport} from './cover-transport.js'
import {smooth} from '../math/mesh.js'

// Two *bind-time* projections. The dorsum and sole bracket the long
// digital tendons. In the shank there may be several free intervals on a
// ray, between bone, calf and skin. Never choose a new interval on a
// moving frame: a change of side can make a whole sheet snap. These are
// registration guides, not extra force-bearing volumes.
function chart(basis,skin,map,faces,width,rows,dx,dy,foot,size){
  const axis=foot?basis.front:basis.up,normal=foot?basis.up:basis.front
  const point=new Vector3()
  const field=new Float32Array(Math.max(size,skin.length))
  function project(p,i){
    point.fromArray(p,i).sub(basis.ankle)
    field[i]=point.dot(basis.out)/dx+width*.5
    field[i+1]=point.dot(axis)/dy-(foot?15:0)
    field[i+2]=point.dot(normal)
  }
  function range(){
    return {high:new Float32Array(width*rows).fill(-Infinity),low:new Float32Array(width*rows).fill(Infinity)}
  }
  const cover=range(),bone=range()
  for(const k of map)project(skin,3*k)
  raster(field,faces,cover.high,cover.low,width,rows)
  return {field,project,cover,bone,add(p,indices){
    for(let i=0;i<p.length;i+=3)project(p,i)
    raster(field,indices,bone.high,bone.low,width,rows)
  }}
}

export const digitalPath=id=>/^(flexor|extensor)(Hallucis|Digitorum)$/.test(id)

export function seatFootTendons(bindings,basis,map,faces,skin){
  // Choose the side of the *insertion*, not the proximal compartment.
  const lateral=id=>id==='fibularisBrevis'||id==='fibularisTertius'
  const edge=id=>id==='anterior'||lateral(id)
  const links=bindings.filter(({part:{id}})=>digitalPath(id)||edge(id)||id==='fibularisLongus'||id==='posterior')
  if(!links.length)return
  const width=165,rows=240,step=Math.max(.00085,basis.length/379)
  const sole=[],point=new Vector3(),size=Math.max(...bindings.map(b=>b.bind.length))
  const height=i=>point.fromArray(skin,3*i).sub(basis.ankle).dot(basis.up)
  for(let i=0;i<faces.length;i+=3){
    const a=faces[i],b=faces[i+1],c=faces[i+2]
    if(Math.min(height(a),height(b),height(c))<.06)sole.push(a,b,c)
  }
  function projectBones(frame){
    const table=chart(frame,skin,map,sole,width,rows,step,step,true,size)
    for(const b of bindings)if(b.bone==='foot'||typeof b.bone==='number')table.add(b.bind,b.part.indices)
    return table
  }
  const sagittal=projectBones(basis)
  const transverse=projectBones({...basis,out:basis.up,up:basis.out})
  for(const {bind,part,local} of links){
    const fit=coverTransport(bind,.0048)
    const sideWall=edge(part.id)
    const {project,field,cover,bone}=sideWall?transverse:sagittal
    const axis=sideWall?basis.out:basis.up
    const sign=part.id.startsWith('extensor')||lateral(part.id)?1:-1
    const digital=digitalPath(part.id)
    const side=sign>0?'high':'low',surface=cover[side],ray=bone[side]
    for(let pass=0;pass<3;pass++){
      fit.goal.set(bind)
      for(let i=0;i<bind.length;i+=3){
        if(local[i+2]<(digital?.039:.012)||local[i+1]>.006)continue
        project(bind,i)
        const x=Math.round(field[i]),y=Math.round(field[i+1])
        if(x<1||x>=width-1||y<1||y>=rows-1)continue
        const z=field[i+2]*sign
        let inner=-Infinity,outer=Infinity
        // Keep the whole width of a narrow tendon in the channel.
        for(let j=y-1;j<=y+1;j++)for(let k=x-1;k<=x+1;k++){
          const h=j*width+k
          inner=Math.max(inner,ray[h]*sign)
          if(Number.isFinite(surface[h]))outer=Math.min(outer,surface[h]*sign)
        }
        if(!Number.isFinite(outer))continue
        const desired=Math.min(outer-.00135,Math.max(z,inner+.0011))
        const ramp=digital?smooth(.039,.065,local[i+2]):smooth(.012,.042,local[i+2])
        const travel=ramp*Math.max(-.002,Math.min(.0038,desired-z))
        point.fromArray(bind,i).addScaledVector(axis,sign*travel).toArray(fit.goal,i)
      }
      fit.apply(bind)
    }
  }
}

// Paint deep structures first. Superficial neighbours use the remaining
// intervals. Keep the imported connectivity, UVs and muscle attachments.
const order=['popliteus','plantaris','posterior','flexorHallucis','flexorDigitorum',
  'anterior','extensorHallucis','extensorDigitorum','fibularisBrevis','fibularisLongus','fibularisTertius']
export function seatCompartments(bindings,basis,map,faces,skin){
  const links=order.map(id=>bindings.find(b=>b.part.id===id)).filter(Boolean)
  if(!links.length)return
  const bones=bindings.filter(b=>b.bone==='calf'||b.shell).map(b=>b.shell?.output??b.part)
  const width=128,rows=152,n=width*rows,dx=basis.length/257
  const q=new Vector3(),tmp=new Vector3()
  const size=Math.max(...bones.map(p=>p.positions.length),...links.map(b=>b.bind.length))
  const {field,project,add,cover,bone}=chart(basis,skin,map,faces,width,rows,dx,basis.length/144,false,size)
  const {high:ceil,low:base}=cover,{high,low}=bone
  // A single interval per solid on each ray. Store the sorted union.
  const stride=2*(links.length+bones.length)
  const span=new Float32Array(n*stride),count=new Uint8Array(n)
  function solid(p,indices){
    high.fill(-Infinity);low.fill(Infinity)
    add(p,indices)
    for(let k=0;k<n;k++)if(low[k]<=high[k]){
      const c=stride*k
      let a=c,b=c+count[k]
      const l=low[k]-.0009,h=high[k]+.0009
      while(a<b&&span[a+1]<l)a+=2
      if(a<b&&h>=span[a]){
        span[a]=Math.min(l,span[a])
        span[a+1]=Math.max(h,span[a+1])
        let j=a+2
        while(j<b&&span[j]<=span[a+1]){
          span[a+1]=Math.max(span[a+1],span[j+1])
          j+=2
        }
        if(j>a+2){
          for(let r=j;r<b;r++)span[r-j+a+2]=span[r]
          count[k]-=j-a-2
        }
      }else if(count[k]<stride){
        for(let r=b-1;r>=a;r--)span[r+2]=span[r]
        span[a]=l;span[a+1]=h
        count[k]+=2
      }
    }
  }
  // Nearest depth with space for cover; an empty column cannot be used.
  function safe(k,d){
    if(!(base[k]+.004<ceil[k]))return Infinity
    const a=Math.max(base[k]+.002,Math.min(ceil[k]-.002,d))
    const b=k*stride,end=b+count[k]
    for(let i=b;i<end;i+=2){
      const l=span[i],h=span[i+1]
      if(a<l)break
      if(a>h)continue
      const okL=l>base[k]+.0019,okH=h<ceil[k]-.0019
      if(okL&&(!okH||a-l<=h-a))return l
      return okH?h:Infinity
    }
    return a
  }
  function fitPath({part,bind,local}){
    const p=part.positions,fit=coverTransport(bind,.0048)
    // Slide across columns as well as along the viewing ray. Otherwise
    // a sample behind the edge of a long bone can jump across its width.
    for(let pass=0;pass<5;pass++){
      fit.goal.set(p)
      for(let i=0;i<p.length;i+=3){
        const t=local[i+1]/basis.length
        if(t<0||t>.98)continue
        project(p,i)
        const x=field[i],y=Math.round(field[i+1]),z=field[i+2]
        const u=Math.round(x),k=u+y*width
        if(u<13||u+13>=width||y<1||y>=rows-1)continue
        let dz=safe(k,z)-z
        if(Math.abs(dz)<1e-9)continue
        let sx=0,d=dz*dz
        for(let m=1;m<=11&&(m-.5)**2*dx*dx<d;m++)for(let j=-m;j<=m;j+=2*m){
          const h=(u+j-x)*dx,v=safe(k+j,z)-z,test=v*v+h*h
          if(test<d){sx=h;dz=v;d=test}
        }
        if(!Number.isFinite(d))continue
        const amount=smooth(0,.065,t)*smooth(.98,.88,t)*Math.min(1,.0038/Math.sqrt(d))
        q.fromArray(p,i).addScaledVector(basis.front,amount*dz).addScaledVector(basis.out,amount*sx).toArray(fit.goal,i)
      }
      fit.apply(p)
    }
  }
  for(const p of bones)solid(p.positions,p.indices)
  const shifts=[]
  for(const link of links){
    const {positions:p,indices}=link.part
    const shift=new Float32Array(p.length/3*2)
    const origin=p.slice()
    fitPath(link)
    solid(p,indices)
    for(let i=0,j=0;i<p.length;i+=3,j+=2){
      q.fromArray(p,i).sub(tmp.fromArray(origin,i))
      shift[j]=q.dot(basis.out);shift[j+1]=q.dot(basis.front)
    }
    shifts.push({p,shift})
  }
  // No charts or raster queries during playback, just fitted offsets
  // in the current tibial frame. They do not accumulate on a seek.
  return carry(shifts)
}

function carry(shifts){
  const q=new Vector3()
  return ({out,front})=>{
    for(const {p,shift} of shifts)for(let i=0,j=0;i<p.length;i+=3,j+=2){
      q.fromArray(p,i).addScaledVector(out,shift[j]).addScaledVector(front,shift[j+1]).toArray(p,i)
    }
  }
}
