// Portrait-local millimetres. Each family shares the same root layout so a
// change to the lower layers need not re-author the part and temple paths.
import {smooth,lerp} from '../../portrait/surface.js'
const {sin,cos,PI,abs,max,min}=Math
const defaults={
  bob:[-142,1,165],straight:[-365,1,210],layers:[-290,7,190],
  waves:[-305,15,142],curls:[-245,18,92],crop:[14,0,140],
  ponytail:[-320,10,170],bun:[-65,0,150],braid:[-348,0,100]
}

export function library(spec){
  const {family,tuck,fringe='open',part=family==='crop'?24:0,lift=10,spread=0,forward=0}=spec
  const [end,amp,cycle]=defaults[family]
  const {ends=[end,end],backEnd=family==='crop'?-56:Math.min(...ends),wave=amp,period=cycle}=spec
  const bob=family==='bob',short=family==='crop'
  const cap=bob||family==='straight'
  const locks=[]
  function add(name,points,width,depth,weight=width,pin=.48,stagger=14,scatter){
    const index=locks.length
    locks.push({name,points,width,depth,weight,pin,stagger,variation:spec.variation??(bob ? .75 : 0),
      tint:index%5===2?.24:index%7===1?.13:0,
      rootLength:(spec.rootLength??0)*(.83+.16*sin(index*1.37)),...scatter&&{scatter}})
  }
  // Generic scalp used for clipped hair: signed side, azimuth from the face,
  // height and clearance. The skull tucks in below the occiput.
  const shell=(s,az,y,out)=>{
    const k=Math.sqrt(max(.12,1-(y/111)**2)),tuckIn=(max(0,34-y)*.26+max(0,-14-y)*.5)*smooth(1.5,2.4,az)
    return [s*sin(az)*(84*k+out),y,cos(az)*(105*k+out-tuckIn)]
  }
  const volumeOf=v=>max(-4,min(10,v*.4)),roofOf=v=>max(0,v*.45)
  // Hairline: temple, sideburn, above the ear, behind it, then the nape.
  const cut=(s,az)=>{
    const tip=max(-40,min(45,ends[s<0?0:1])),nape=max(-75,min(20,backEnd))
    const temple=lerp(34,tip-36,smooth(.84,1.24,az))
    const ear=lerp(temple,tip,smooth(1.34,1.50,az))
    return lerp(ear,nape,smooth(1.74,2.32,az))
  }
  const opening=spec.opening??(family==='bob'?15:3)
  const turnIn=spec.turnIn??(family==='bob'?23:0)
  const gathered=['ponytail','bun','braid'].includes(family)
  const tie=family==='bun'?[0,89,-99]:[0,family==='braid'?-81:35,-122]
  for(const s of [-1,1]){
    const side=s<0?'Left':'Right',expose=tuck==='both'||tuck===side.toLowerCase()
    const bottom=ends[s<0?0:1]
    // A fan from the part to the temple, behind the ear and around the
    // occiput. Adjacent arcs overlap so the forehead doesn't end in a shelf.
    const arcs=short?18:23
    for(let i=0;i<arcs;i++){
      const u=i/(arcs-1),theta=.62+u*2.49
      const a=sin(theta),b=cos(theta),phase=i*.91+s
      const front=i<8,ear=i>=5&&i<=10
      const tucked=expose&&i>=2&&i<=10
      const z0=79-153*u,x0=part*(1-u)+s*(1.2+1.6*sin(i))
      const y0=111*Math.sqrt(max(.12,1-(z0/105)**2-(x0/84)**2))
      const top=lift+2*sin(phase),volume=spread
      const points=[[x0,y0,z0]]
      for(const t of [.18,.39,.62,.81,1]){
        const k=sin(t*PI/2),h=cos(t*PI/2)
        const gap=(1-smooth(0,7,i))*opening
        const x=x0*(1-k)+s*(a*(98+volume)+2*sin(phase)+5*b+gap*k*k)*k
        const z=lerp(z0,b*(116+volume*.6),k*k)+b*8*sin(t*PI)-gap*k*k*.85
        const y=(y0+top*smooth(0,.28,t))*h+sin(PI*t)*(9+11*abs(b))+(front?10:0)*k
        // Pull the upper arc in gradually so side smoothing leaves a rounded crown.
        const flatten=cap?sin(t*PI)*(1-smooth(.28,.7,t))*(front?7:3):0
        points.push([x*(cap?1-.15*smooth(33,95,y):1),y-flatten,z])
      }
      const name=side+' '+(tucked?'tuck':front?'frame':ear?'side':'back')+' '+(i+1)
      if(gathered){
        // The gathered front clears the temple before turning behind the skull.
        if(i<13){
          points.splice(3)
          points.push([s*78,60+u*25,50-95*u],[s*91,36+u*38,-14],[s*66,24+tie[1]*.42+u*28,-85])
        }else points.splice(3)
        points.push([s*(i<13?31:16),tie[1]*.78+(i-12)*1.2,-112],[...tie])
        if(family==='ponytail'){
          for(let j=1;j<=12;j++){
            const t=j/12
            points.push([s*a*38*t+wave*sin(phase+t*10)*t,35+(min(-130,backEnd)-35)*t+36*sin(PI*t),
              -122-58*sin(t*PI*.8)+b*21*t])
          }
        }
        add(name,points,22,9,19,.8,5)
        continue
      }
      if(short){
        // The long top only covers the upper sides. Its ends step between
        // three levels so the layers below show through instead of one shelf.
        const az=front?.62+.13*i:1.62+(i-8)*.172
        const step=i%3,end=shell(s,az,front?46-4*i-7*step:cut(s,az)+(30-11*step)*(1+.9*smooth(1.9,2.8,az)),4+volumeOf(spread))
        const over=shell(s,az*.96,72+roofOf(lift),7+roofOf(lift)*.5+volumeOf(spread))
        const rise=5+roofOf(lift)
        add(name,[[x0,y0,z0],[lerp(x0,over[0],.32),y0+rise*.75,lerp(z0,over[2],.22)+(front?5+forward*.35:0)],
          [lerp(x0,over[0],.72),lerp(y0,over[1],.56)+rise*.7,lerp(z0,over[2],.62)+(front?6+forward*.5:0)],over,end],26,11,24,.88,16,9)
        continue
      }
      if(tucked){
        points.splice(4)
        points.push([s*78,39,51-6*i],[s*90,20,-9],[s*86,-36,-42])
      }
      const start=points.at(-1),isFront=front&&!tucked
      const target=isFront?bottom:backEnd
      const stagger=bob?7:family==='layers'?38:25
      const endY=min(-75,target+stagger*(.5+.5*sin(phase*1.8))+(bob&&!front?2:0))
      const steps=min(56,max(5,Math.ceil((start[1]-endY)/min(35,period/6))))
      for(let j=1;j<=steps;j++){
        const t=j/steps,y=lerp(start[1],endY,t),down=smooth(-10,98,-y),drape=smooth(51+4*i,205+5*i,-y)
        const bend=(1.1+phase*.94)-y*2*PI/period
        const w=wave*smooth(0,83,-y)*(.76+.24*sin(phase))
        const x=abs(start[0])+down*(isFront?11:3)*a+drape*(isFront?12-17*a:5*a)
        const z=bob?start[2]-down*b*6:isFront?lerp(start[2],88+forward+25*b+14*sin(i*1.3),drape):lerp(start[2],-92-26*abs(b),drape)
        const amount=bob?(isFront?1.4:a*.87):(isFront?1:a*.75)
        const roll=(turnIn+wave*.12*cos(i))*smooth(bob ? .52 : .5,1,t)*amount
        points.push([s*(x+w*sin(bend)-roll),y,
          z+w*cos(bend)*.67+(bob?-(9+max(0,-b)*turnIn*.66)*b*smooth(.5,1,t):0)])
      }
      add(name,points,front?23:26,front?11:14,front?24:20,.5,bob?8:19)
      if(i%2===0){
        const soft=points.map(([x,y,z],j)=>{
          const k=smooth(0,5,j),d=smooth(0,165,-y)
          return [x+s*k*(3+3*sin(j*.82+phase)+d*6*cos(j*.76+i)),y+d*12*sin(i+1),
            z+k*(4*b+d*7*sin(i+j*.6))]
        })
        add(side+' detail '+(i+1),soft,7,5,3,.46,12)
      }
    }
    if(bob&&!expose){
      for(let j=0;j<5;j++){
        const z=36-10*j
        const y=min(-90,bottom+3+5*sin(j))
        add(side+' bend '+j,[[s*64,63,21-j*6],[s*79,48,z*.8],[s*89,0,z*.83],
          [s*94,y*.45,z*.88],[s*97,y*.68,z],[s*89,y*.85,z+3],[s*(95-turnIn+3*sin(j)),y,z+9]],24,13,13,.45,8)
      }
    }
    // Clipped sides and nape. Three overlapping rows get shorter and closer to
    // the scalp toward a hairline that rises over the ear.
    if(short)for(let row=0;row<3;row++){
      const n=8,label=['upper','lower','fade'][row]
      for(let i=0;i<n;i++){
        const az=.80+(i+.5*(row%2))*(2.30/(n-1)),line=cut(s,az)
        const [from,to]=[[44,17],[27,7],[12,-3]][row],jag=3*sin(i*2.3+row*1.7+s)
        const tall=1+.8*smooth(1.9,2.7,az),top=line+from*tall+jag,length=1.35*(from-to)*(1+.3*(tall-1)),out=[10,7.5,5.5][row]+volumeOf(spread)*.6
        const back=.22*(1-smooth(1.9,2.7,az))
        const path=[0,.35,.7,1].map((k,j)=>shell(s,az+back*k,top-length*k,j?out*(1-.2*k*k):0))
        add(side+' '+label+' '+(i+1),path,26,[4,3,2][row],[34,32,30][row]*(.85+.6*smooth(1.8,2.6,az)),.9,3,[17,14,11][row])
      }
    }
    // Support under the visible sweep. Root at the parietal ridge.
    for(let i=0;i<(short?0:11);i++){
      const t=.92+i*.21,a=sin(t),b=cos(t)
      const x=s*a,z=b
      const path=[[x*65,62,z*84],[x*84,38,z*107],[x*88,8,z*110]]
      if(gathered){
        path.push([x*75,-31,min(-48,z*110)],[x*39,-21+tie[1]*.38,-105],[...tie])
      }else{
        if(expose&&i<5)path.splice(1,2,[s*81,32,9],[s*85,-13,-42])
        const tail=path.at(-1),limit=min(-68,backEnd+(bob?4:34+18*sin(i)))
        path.push([tail[0],-55,tail[2]-10],[tail[0]*(bob ? .71 : .97),limit,tail[2]-(bob?3+min(0,b)*turnIn:30)])
      }
      add(side+' support '+(i+1),path,24,9,13,.69,7)
    }
    if(gathered){
      // Under the swept outer locks, a continuous scalp-following fan
      // converges behind the ear and fills the exposed parietal region.
      for(let j=0;j<17;j++){
        const t=j/16,angle=.43+1.52*t
        const rail=[[s*(7+24*t),99-18*t,37-86*t]]
        for(let k=1;k<=7;k++){
          const u=k/7,lat=1.36-u*angle*.86
          const az=.96+t*.98+u*.63
          rail.push([s*91*sin(az)*cos(lat),116*sin(lat),112*cos(az)*cos(lat)])
        }
        rail.push([s*36,lerp(rail.at(-1)[1],tie[1],.58),-105],[...tie])
        add(side+' lining '+j,rail,27,12,20,.92,3)
      }
    }
    if(fringe!=='open'){
      for(let j=0;j<7;j++){
        const u=j/6,arc=fringe==='curtain',thin=fringe==='wispy'
        const reach=arc?52+u*26:5+u*60
        const y=arc?-15-66*u:10+7*sin(j*3+s)+(thin?9*cos(j):0)
        add(side+' fringe '+(j+1),[[part+s*(2+12*u),84,67],[part*.9+s*(8+25*u),87,91],
          [part*.56+s*reach*.78,55,112-u*11],[s*reach,y,112-u*u*25]],
          thin?7:14,5,thin?5:12,.57,6)
      }
    }
  }
  // A few locks run over the part so the two halves do not meet in a notch.
  if(short)for(let j=0;j<5;j++){
    const z=58-26*j,y=z=>111*Math.sqrt(max(.2,1-(z/105)**2)),x=part*(.9-.18*j)+5*sin(j*2.1)
    add('Crown '+(j+1),[[x,y(z),z],[x+3,y(z+14)+5+lift*.35,z+14],[x+6*sin(j),y(min(92,z+32))+3+lift*.25,z+32]],26,8,14,.88,12,14)
  }
  if(family==='bun'||family==='braid'){
    for(let j=0;j<9;j++){
      const s=j%2?1:-1,p=[[s*(j+1)*4,83,-64],[s*19,46,-108],[...tie]]
      for(let i=1;i<=27;i++){
        const t=i/27,phase=j*2*PI/9
        if(family==='bun'){
          const angle=t*PI*2.1+phase,r=41*sin(PI*t)**.55
          p.push([r*cos(angle),89+r*sin(angle),-99-58*sin(PI*t)-12*t])
        }else{
          const angle=t*PI*5+phase,r=24-16*t
          p.push([r*sin(angle),lerp(-81,min(-180,backEnd),t),-122+r*.6*sin(2*angle)])
        }
      }
      add(family+' '+(j+1),p,18,12,26,.84,6)
    }
  }
  return locks
}
