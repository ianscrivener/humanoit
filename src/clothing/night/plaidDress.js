// A bias-cut sundress with a folded V neckline, a fitted midriff and two
// offset handkerchief skirts. All pattern dimensions are in wearer's mm.
import {CatmullRomCurve3,DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping,SRGBColorSpace,Texture,Vector3} from 'three'
import {waistHeight} from '../pattern-fit.js'
import {bodyColliders} from '../cloth-contact.js'
import {bell,crease,grid,mix,settle,smooth,tape} from '../sand-finish.js'

const {abs,sin,cos,PI}=Math
const check=(name,fit={},opacity=1)=>({name,fabric:'woven',color:'#eff7f7',fit,
  material:{roughness:.82,weaveTiling:13,weaveContrast:.38,weaveNormalStrength:.79,opacity}})
export const regions={
  whole:check('Whole',{ease:0,length:100}),
  bodice:check('Bias bodice'),
  midriff:check('Midriff'),
  waist:check('Waist tape'),
  skirt:check('Flared skirt'),
  lining:check('Pointed underskirt',{},.62),
  trim:check('Binding and straps'),
  tie:{...check('Neckline bow'),color:'#ffffff'}
}

// 2/2 twill with one sett across the warp and a double sett down the
// weft. The bright overcheck alternates with an ink stripe every 73 mm.
// Quantise to whole yarns so that an interrupted white thread still
// reads as a thread when seen along the grain.
function tartan(){
  const n=768,reeds=n/2,data=new Uint8Array(n*n*4)
  let state=97321
  const noise=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296-.5)
  // Brushing exposes flecks and clumps of pale fibre between the dyed
  // strands. Interpolate on a torus so all octaves tile with the check.
  function nap(step){
    const side=n/step,a=Float32Array.from({length:side*side},noise)
    return (x,y)=>{
      const i=Math.floor(x/step),j=Math.floor(y/step),k=(i+1)%side
      const p=j*side,q=(j+1)%side*side,u=x/step-i,v=y/step-j
      return mix(mix(a[p+i],a[p+k],u),mix(a[q+i],a[q+k],u),v)
    }
  }
  const fleck=nap(6),fuzz=nap(16),mottle=nap(64)
  const yarn=(i,alternate)=>{
    const k=abs((i%192)-96)
    if(k<5)return i>192?(alternate?4:173):216
    if(k<10)return 13
    if(k<15)return 183
    if(k<21)return 67
    if(k<27)return 95
    if(k<32)return 51
    if(k<39)return 105
    if(k<43)return 41
    if(k<46)return 172
    if(k<56)return 78
    if(k<58)return 46
    if(k<63)return 59
    return k<69?14:24
  }
  const dye=alternate=>Array.from({length:reeds},(_,i)=>yarn(i,alternate)*(1+.32*noise()))
  const warp=dye(false),weft=dye(true)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const k=(y*n+x)*4
    const i=x>>1,j=y>>1,across=(x+y)%4<2
    const grain=1+.56*noise()+.086*sin((across?x:y)*1.75+(across?y:x)*.71)
    const variation=1+.43*fleck(x,y)+.24*fuzz(x,y)+.15*mottle(x,y)
    const value=Math.min(255,variation*(grain*mix(warp[i],weft[j],across?.23:.77)))
    data[k]=value;data[k+1]=value;data[k+2]=value;data[k+3]=255
  }
  const t=new DataTexture(data,n,n)
  t.wrapS=t.wrapT=RepeatWrapping
  t.repeat.set(1/.156,1/.146)
  t.colorSpace=SRGBColorSpace
  t.minFilter=LinearMipmapLinearFilter
  t.magFilter=LinearFilter
  t.generateMipmaps=true
  t.anisotropy=8
  t.needsUpdate=true
  return t
}
let plaid,placeholder,users=0
export function finish(material,region,{precompile}={}){
  material.map=precompile?placeholder??=new Texture():plaid??=tartan()
  const compile=material.onBeforeCompile,baseKey=material.customProgramCacheKey()
  material.customProgramCacheKey=()=>baseKey+'-bias-twill'
  material.onBeforeCompile=shader=>{
    compile(shader)
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <map_fragment>',`
        #ifdef USE_MAP
          if(g_kind==FAB_WOVEN&&!g_colorMapSet){
            float theta=radians(g_rotation);
            vec2 sett=mat2(cos(theta),sin(theta),-sin(theta),cos(theta))*vFabricUV;
            // Uneven picks in the cloth bow slightly around one another.
            vec2 slub=sin(sett.yx*145.+2.*cos(sett*110.))+.24*cos(sett.yx*604.);
            vec2 waviness=.0013*sin(sett.yx*57.+.5*cos(sett*79.));
            vec3 pick=texture2D(map,(sett+.67*waviness+.00026*slub)*(g_mapScale*.25)/vec2(.156,.146),.30).rgb;
            // Short brushed fibres bridge neighbouring strands. Let the
            // cloth retain more coverage along dense pearl overchecks.
            diffuseColor.rgb*=pick;
            diffuseColor.a+=diffuseColor.a*(1.-diffuseColor.a)*1.38*(sqrt(pick.g)-.27);
          }
        #endif
      `)
      .replace('#include <lights_physical_fragment>',`
        #include <lights_physical_fragment>
        // Soft, low-lustre spun yarn. Grazing fibres soften the sharp
        // black edges where the fabric turns through a fold.
        if(g_kind==FAB_WOVEN){
          float fibre=sqrt(diffuseColor.g);
          material.specularColor*=.045+.37*fibre;
          material.diffuseColor+=.080*sqrt(diffuseColor.rgb)*pow(grazing,2.5);
        }
      `)
  }
  if(precompile)return
  users++
  function release(){
    material.removeEventListener('dispose',release)
    if(--users===0){
      plaid.dispose()
      plaid=null
    }
  }
  material.addEventListener('dispose',release)
}

function grain(b,id,x,y,angle=0){
  b.uv[id*2]=.001*(x*cos(angle)-y*sin(angle))
  b.uv[id*2+1]=.001*(y*cos(angle)+x*sin(angle))
}

export function cut(b,body,frame,item){
  const at=name=>new Vector3().fromArray(frame.joints,body.jointNames.indexOf(name)*3)
  const mm=(at('neck_01').y-b.waist)/329
  const {ease,length}=item.regions.whole.fit
  const extra=Math.max(-3,Math.min(32,ease*.62))
  const drop=Math.max(.73,Math.min(1.55,length/100))
  const width=at('thigh_l').x/mm/86.4
  const world=(x,y,z)=>new Vector3(x*mm,b.waist+y*mm,z*mm)
  const halves=[],panels=[],n=36,lower=14,upper=24
  // Common horizontal section for the V, side seam and narrow back.
  function section(a,h){
    const r=sin(a),c=cos(a),front=c>=0
    const bust=bell((h-148)/61)
    const radius=(114.5+28*smooth(h/171)+extra)*(.57+.43*width)
    const mid=48-28*smooth(h/170)
    const zTip=front?140+35*bust-17*smooth((h-175)/54):-39-47*smooth(h/230)-4*bell((h-127)/39)
    const z=mix(mid,zTip,Math.sqrt(Math.max(0,1-r**(front?2.5+1.45*bust:2.35))))
    const hollow=front?4.9*bust*bell(r/.26):0
    return world((radius+3*bust)*r,h,z+extra*c-hollow)
  }
  for(const sign of [-1,1]){
    const quarters=[]
    for(const face of [1,-1]){
      const front=face===1,reverse=sign!==face
      const height=u=>front?(u<.5?157+141*u:144+83.5*(1-smooth((u-.5)*2))):144-16*cos(u*PI/2)
      const join=u=>front?68+34*bell(u/.22)-8*bell((u-.52)/.18)+16*smooth((u-.52)/.43):84-14*(1-u)
      const part=(name,count,high)=>{
        const rows=grid(b,name,n,count,(u,v)=>{
          const a=(front?u:2-u)*PI/2
          const h=high?mix(join(u),height(u),v):mix(-11,join(u),v)
          const p=section(a,h)
          // Turn in towards the underbust seam and spring out again over
          // the shaped cup instead of enclosing the whole front in a cone.
          if(front)p.z+=mm*smooth((1-u)/.2)*bell((u-.31)/.28)*(7*bell((h-121)/41)-6*bell((h-71)/13))
          p.x*=sign
          return p
        },reverse)
        rows.fold=(u,v,p)=>{
          const y=(p.y-b.waist)/mm
          if(!high)return 2.7*crease((y-14-42*u+5*sign)/5)*bell((u-.68)/.2)+
            2.1*crease((y-12-46*(1-u)-7*sign)/5)*bell((u-.83)/.29)+
            2.5*crease((u-.42+.04*v+.08*sign)/.042)*bell(v/.24)
          if(!front)return 0
          return 4.3*bell(u/.31)*crease((y-135+67*u)/6)+
            2.6*bell(u/.21)*crease((y-139+155*u)/5)-
            1.6*bell((u-.82-.19*v)/.038)*bell(v/.51)+
            1.9*bell((u-.49)/.35)*crease((v+.018)/.055)+
            1.1*sin(65*u+v*6)*bell((u-.33)/.25)*bell(v/.23)
        }
        panels.push(rows)
        return rows
      }
      const mid=part('midriff',lower,false),top=part('bodice',upper,true)
      quarters.push({mid,top,face})
    }
    halves.push({sign,quarters})
  }
  // Cross section of a deep inverted front fold. The bias doubles back
  // twice before joining the full-width sweep of the skirt.
  const pleat=[[0,-44],[5,-28],[12,-8],[23,6],[31,18],[29,21],[22,20],
    [18,19],[15,22],[17,25],[27,30],[40,37],[52,32],[60,18],
    [65,-6],[67,-21],[71,-34],[75,-36],[83,-26],[93,-14]]
  const tree=bodyColliders(body,frame)[0].tree
  settle(b,panels,tree,.0087)
  // Compression of the waist stay. Shared seam points move only once
  // and carry the skirt and both folded edges of the band with them.
  const cinched=new Set()
  for(const {quarters} of halves)for(const {mid} of quarters)for(const row of mid)for(const {id,p} of row){
    if(!cinched.has(p)){
      const pull=smooth((55-(p.y-b.waist)/mm)/47)
      p.x*=1-.019*pull
      p.z=mix(p.z,mm*48,.021*pull)
      p.y-=mm*pull*(.8+1.8*sin(p.x*18)-.8*cos(p.z*34))
      cinched.add(p)
    }
    p.toArray(b.positions,id*3)
  }
  for(const {sign,quarters} of halves){
    for(const {mid,top,face} of quarters){
      const side=face*sign
      for(const rows of [top,mid])for(const [j,row] of rows.entries()){
        for(const [i,v] of row.entries()){
          const y=(v.p.y-b.waist)/mm
          const u=i/n
          // Continue the grain across the side panel from the armscye
          // to the waist. The gathering is confined to the bust seam.
          const pull=face===1?bell((u-.42)/.18)*bell((y-106)/54):0
          const across=face===1?201*u:201+166*(1-u)
          const tension=face===1?bell(u/.51):0
          const dip=rows===top?10*tension:0
          grain(b,v.id,sign*(across+8*pull)-8,y+4*pull-11-dip,.685)
          const dark=rows===top?.42*tension*bell(j/4)+.42*bell(u/.21)*bell((y-135)/36)
            :.49*tension*bell((j-lower)/4)+.21*bell(j/2)+.34*bell(u/.08)
          b.occlusion[v.id]=Math.min(.94,b.occlusion[v.id]+dark)
        }
      }
      const bound=b.regions.length
      tape(b,'trim',top.at(-1),6.5,-side)
      for(let k=bound;k<b.regions.length;k++)grain(b,k,b.uv[2*k]*1000+44,b.uv[2*k+1]*1000+16,.79)
      const welt=b.regions.length
      tape(b,'trim',top[0],1.2,side,false)
      for(let k=welt;k<b.regions.length;k++){
        const offset=k-welt,anchor=top[0][offset%(n+1)].id
        b.uv[2*k]=b.uv[2*anchor]
        b.uv[2*k+1]=b.uv[2*anchor+1]+.0002*(Math.floor(offset/(n+1))-3)
      }
      const start=b.regions.length
      tape(b,'waist',mid[0],17,side)
      for(let k=start;k<b.regions.length;k++)grain(b,k,b.uv[2*k]*1000+3,b.uv[2*k+1]*1000+6,.028*sign)
      if(face===1)tape(b,'trim',mid.concat(top.slice(1)).map(row=>row[n]),1.8,side,false)
      if(face===1&&sign===1)tape(b,'trim',mid.map(row=>row[0]),1.4,side,false)
      makeSkirt(mid[0],face,sign)
    }
    // A narrow folded shoulder strip following an arc over the shoulder.
    const front=quarters[0].top.at(-1)[n/2].p,rear=quarters[1].top.at(-1)[n/2].p
    const path=new CatmullRomCurve3([front,world(sign*104,261,90),world(sign*105,300,59),
      world(sign*103,324,15),world(sign*101,312,-36),world(sign*100,253,-73),rear])
    const selvedge=[-3,-3.5,-3.2,0,3.2,3.5,3]
    const strip=grid(b,'trim',6,54,(u,v,i)=>{
      const p=path.getPoint(v)
      p.x+=sign*mm*selvedge[i]
      return p
    },sign<0)
    // Close to the tee along its whole length. Use the final normal so
    // the raised welts run continuously over the shoulder.
    for(const [j,row] of strip.entries())for(const [i,v] of row.entries()){
      const p=v.p
      if(tree.closest(p.x,p.y,p.z,.048,null)){
        const normal=new Vector3(tree.nx,tree.ny,tree.nz)
        const gap=tree.dx*tree.nx+tree.dy*tree.ny+tree.dz*tree.nz
        const anchor=smooth(Math.min(j,strip.length-1-j)/7)
        // Fold the last half millimetre of each selvedge beneath the
        // strap so that a turned edge rests on the shoulder.
        const turn=i===0||i===6?.00108:i===1||i===5?.00042:0
        // Keep the chord between strap rows clear of the tee's crown.
        const crown=.00086*bell((j-25)/4)+.00048*bell((j-24)/10)
        const clearance=.0041+crown+.0011*bell((j-7)/5)-turn
        p.addScaledVector(normal,anchor*Math.max(-.012,clearance-gap))
        p.toArray(b.positions,v.id*3)
        v.normal=normal
      }else v.normal=new Vector3(0,1,0)
    }
    for(const i of [2,4])tape(b,'trim',strip.map(row=>row[i]),1.45,sign,false)
    const knot=quarters[0].top.at(-1)[0].p
    bow(knot,sign)
  }

  function makeSkirt(waist,face,sign){
    let shell
    for(const inner of [false,true]){
      const region=inner?'lining':'skirt'
      const N=inner?48:pleat.length*4,M=inner?17:23
      // Reach the high side edge in one flowing arc. Shorten the convex
      // parts of the sweep where the grain is pulled taut over a ridge.
      const outerHem=u=>304+99*(1-sin(u*PI*.5))+18*bell((u-.135)/.043)+20*bell((u-.058)/.018)
        +sin(PI*u)*(6*sin(7*u+sign)+3*sin(13*u+face)-5*cos(6*PI*u))
        +sign*10*bell((u-.139)/.039)*smooth(u/.055)
        +smooth((u-.31)/.29)*(8+(20+9*face)*sin(PI*u)+5*sin(15*u)*sin(PI*u))
        -10*bell((u-.905)/.077)
      function hem(u){
        if(!inner)return outerHem(u)
        // The lining hangs in offset points behind the front folds.
        const peak=(loc,w,power)=>Math.max(0,1-(abs(u-loc)/w)**power)
        const corner=(190+sign*7)*peak(.5,.33,1.27)
        const diagonal=(54-68*face*sin(PI*u))*smooth((u-.52)/.14)
        return 315+Math.max(corner,diagonal)+(face===1?160+sign*8*smooth(u/.06):37)*peak(.0625,.136,1.14)
      }
      // The chiffon points are sewn to the inside of the skirt at a low
      // facing, avoiding a second skin-tight layer over the hips.
      const level=(u,v)=>mix(inner?239:0,hem(u),v)
      function point(u,v,idx){
        const h=level(u,v),t=h/335
        const a=u*PI*.5
        const amount=Math.min(1,t)**.84
        const bias=sin(PI*u)*(.026*sin(8*u+t+face)+.028*sign*sin(3*t)+.022*sin(12*u+face*sign)
          +.018*sign*bell((t-.89)/.39))
        const az=(u+bias)*PI*.5
        const fold=13*cos(12*az)+10*cos(22*az)+4*cos(36*az)*bell((u-.45)/.36)
          -13*bell((az-.58-.09*t)/.066)-10*bell((az-1.13+.073*t)/.043)
        const roll=inner?19*sin(17*PI*u)*smooth((t-.89)/.39):0
        const side=1-.55*smooth((u-.78)/.18)
        const gather=4.5*sin(42*az+t*3+sign)*bell((h-48)/54)*sin(u*PI)
        const pull=amount*((inner?-26:0)+fold*side+roll)+gather
        const flare=t-.072*Math.log1p(Math.exp((t-1.04)/.072))
        const x=115+extra+width*(145*flare+16*sin(PI*flare))+pull
        const z0=48-45*smooth(h/278)
        const reach=(face>0?92:87)+(face>0?70:83)*flare+pull
        const p=world(sign*sin(a)*x,-11-h*drop,z0+face*reach*cos(a))
        if(inner){
          const underlap=smooth((u-.70)/.27)*smooth((h-299)/44)
          p.x-=mm*sign*underlap*28
          const inward=bell(u/.074)+.52*bell((u-.19)/.05)
          p.z-=mm*face*47*inward*(1-smooth((h-302)/74))
          if(h<287){
            // Follow the actual outer panel along a shared seam.
            const index=u*(shell[0].length-1),i=Math.floor(index)
            const sample=k=>{
              const row=239/outerHem(k/(shell[0].length-1))*(shell.length-1)
              const j=Math.floor(row)
              return shell[j][k].p.clone().lerp(shell[j+1][k].p,row-j)
            }
            const a=sample(i).lerp(sample(Math.ceil(index)),index-i)
            p.lerp(a,1-smooth((h-239)/48)).setY(b.waist-mm*(11+h*drop))
            p.z-=face*mm*10*bell((h-260)/12)*bell(u/.22)
          }
          p.z-=mm*face*21*smooth((h-324)/91)*(1-smooth(u/.21))
          const twist=smooth((h-367)/95)*(1-smooth(u/.18))*smooth(u/.055)
          p.x+=mm*sign*twist*(10*sin(h/17+1.8*sign)+8+3*sign)
          p.z+=mm*twist*14*cos(24*u+h/24)
          // The corner of a square cut on the bias buckles in two
          // alternating turns. The rolled edge leads each change in
          // direction before the rest of the fabric follows.
          const hanging=smooth((h-305)/86)*smooth((u-.19)/.15)*smooth((1-u)/.33)
          const depth=smooth((h-350)/157),spread=Math.tanh(5.6*(u-.5))
          const bend=(.079+.004*sign)*(h-381)+.14*sign+.37*face+.66*spread
          const curl=cos(bend)
          const rollOff=curl*(.82+.18*curl*curl)
          const drape=193-28*depth-5*bell((h-436)/47)+(9+6*spread)*rollOff
          const fall=144-35*depth+(8-5*spread)*rollOff
          p.x=mix(p.x,mm*sign*(drape+(25+2*depth)*spread),hanging)
          p.z=mix(p.z,mm*face*(fall-(19+6*depth)*spread+4*sin(bend)),hanging)
        }else if(idx<pleat.length){
          const [dx,dz]=pleat[idx]
          const drift=sign*4*sin(4*t)+2*sin(7*t+face)+7*bell((t-.97)/.44)
          // Let the fold round over the hip and curl back underneath
          // at the free lower edge, instead of holding its full depth.
          const turnOut=.05+.95*smooth(idx/8)
          const returnAtHem=turnOut*(8*smooth(h/295)+(face===1?48:44)*smooth((h-316)/123))
          // The return is shallower over the seat.
          const bridge=face<0?25*bell((h-169)/99)*bell(u/.064):0
          const lip=bell((idx-9)/4)*smooth(idx/4)
          const section=world(sign*(dx*(.23+.77*flare)+drift*smooth(idx/4)+lip*sign*6*amount),
            -11-h*drop,z0+face*((face>0?92:87)+70*flare+dz*(.08+.92*amount)-returnAtHem+bridge))
          p.lerp(section,smooth(h/88)*(1-smooth((u-.18)/.07)))
        }
        if(h>=45)return p
        const start=u*n,i=Math.floor(start)
        const seam=waist[i].p.clone().lerp(waist[Math.min(n,i+1)].p,start-i)
        const height=p.y
        p.lerp(seam,1-smooth(h/45)).setY(mix(seam.y,height,Math.min(1,.78+h/100)))
        // The folded seam allowance sits just below the fitted waist.
        const lip=mm*2.5*smooth(h/14)*smooth((45-h)/22)
        p.x+=sign*lip*sin(a)
        p.z+=face*lip*cos(a)
        return p
      }
      const rows=grid(b,region,N,M,point,sign===face)
      if(!inner)shell=rows
      const tangent=new Vector3(),down=new Vector3(),dir=new Vector3()
      for(const [j,row] of rows.entries())for(const [i,v] of row.entries()){
        const u=i/N,h=level(u,j/M)
        // Unroll the flared gores around a virtual cone, so the warp
        // radiates from the waist rather than stretching across the folds.
        const a=(u-.735)*.65
        const radius=(inner?270:271)+1.025*h*drop
        const tuck=inner?0:(1-smooth(u/.233))
        // Offset the cut on opposite gores. The loose right-hand fold
        // takes in extra cloth at the waist before falling open below.
        const pitch=radius*sin(a)-(.15-.018*sign)*radius*tuck+13*sign-13
        const overlap=inner?0:(14+7*sign)*bell((u-.31)/.29)*smooth(h/280)
        const along=radius*cos(a)-262+9*sign-(25-8*sign)*tuck+5*sign*bell(h/100)
        if(inner)grain(b,v.id,face*(u-1)*263,h-336,.49)
        else grain(b,v.id,pitch+overlap,along,.032*sign)
        // Estimate how much of the sky is obscured by adjacent folds
        // on three scales. Preserve the bright outer turn of each roll.
        tangent.subVectors(row[Math.min(i+1,N)].p,row[Math.max(0,i-1)].p)
        down.subVectors(rows[Math.min(j+1,M)][i].p,rows[Math.max(j-1,0)][i].p)
        tangent.cross(down).normalize().multiplyScalar(-face*sign)
        let cavity=0
        if(!inner)for(const n of [3,6,10]){
          const span=Math.min(n,i,N-i)
          if(!span)continue
          const rise=dir.subVectors(row[i-span].p,v.p).normalize().dot(tangent)
            +dir.subVectors(row[i+span].p,v.p).normalize().dot(tangent)
          cavity=Math.max(cavity,rise-.16)
        }
        const hinge=inner?.06+.12*bell((h-337)/45)+.56*bell(u/.16):.99*(1-smooth((u-.079)/.045))
        b.occlusion[v.id]=Math.min(.99,hinge+.38*bell(h/23)+.34*bell((u-.21)/.047)+.43*cavity)
      }
      const edge=rows.at(-1)
      for(const [i,v] of edge.entries()){
        const tangent=edge[Math.min(i+1,N)].p.clone().sub(edge[Math.max(i-1,0)].p)
        v.normal=tangent.cross(v.p.clone().sub(rows.at(-2)[i].p)).normalize().multiplyScalar(-sign*face)
      }
      const first=b.regions.length
      tape(b,region,edge,inner?2.25:1.9,sign*face,false)
      for(let k=first;k<b.regions.length;k++){
        grain(b,k,1000*b.uv[k*2],1000*b.uv[k*2+1]+.7)
        b.occlusion[k]=Math.min(.94,b.occlusion[k]+(inner?.54:.26))
      }
    }
  }

  function bow(p,sign){
    // Flattened bias tape with one long and one short tail.
    const loop=[[0,1,1],[19,-6,7],[33,-28,9],[34+3*sign,-47,16],[24,-53+sign*4,22],[14,-29,24],[3,0,10]]
    const tail=sign>0?[[3,-3,7],[13,-24,12],[25,-65,6],[30,-88,10],[37,-101,13],[33,-107,12]]:
      [[2,-3,9],[8,-28,11],[6,-71,2],[8,-113,2],[15,-125,4],[14,-139,7],[9,-142,5]]
    for(const points of [loop,tail]){
      const path=new CatmullRomCurve3(points.map(([x,y,z])=>p.clone().add(new Vector3(sign*x,y,z+1).multiplyScalar(mm))))
      const ribbon=grid(b,'tie',8,42,(u,v)=>{
        const center=path.getPoint(v),axis=path.getTangent(v)
        const cross=new Vector3().crossVectors(axis,new Vector3(0,0,1)).normalize()
        cross.applyAxisAngle(axis,.55*sin(PI*v*3)+v*sign*.9)
        const up=new Vector3().crossVectors(cross,axis)
        const tip=points===tail?smooth((v-.91)/.09):0
        return center.addScaledVector(cross,mm*(3.7+1.6*tip)*cos(2*PI*u))
          .addScaledVector(up,mm*(1.8+1.5*tip)*sin(2*PI*u))
      })
      for(const row of ribbon)for(const [i,v] of row.entries())
        grain(b,v.id,38+1.78*i,29+v.v*1000,.091*sign)
    }
    if(sign===1){
      const knot=grid(b,'tie',18,8,(u,v)=>p.clone().add(new Vector3(
        (v-.5)*13,7*sin(2*PI*u),7.8+7.2*cos(2*PI*u)).multiplyScalar(mm)))
      for(const row of knot)for(const v of row)grain(b,v.id,34+1000*b.uv[2*v.id],12+v.v*1000,.5)
    }
  }
}

// In the seated pose the whole front rests on both thighs. Carry its
// folds along the common heading of the knees, letting the back turn
// underneath the seat instead of binding each point to its nearer leg.
function seatedSkirt(cut,ref,frame,body,p){
  const waist=waistHeight(ref)
  const index=name=>3*body.jointNames.indexOf(name)
  const hip=index('pelvis'),l=index('thigh_l'),r=index('thigh_r')
  const kl=index('calf_l'),kr=index('calf_r'),j=frame.joints
  const scale=(ref.joints[index('neck_01')+1]-waist)/.329
  const dx=j[l]-j[r],dz=j[l+2]-j[r+2],span=Math.hypot(dx,dz)||1
  const ux=dx/span,uz=dz/span
  const sweep=((j[kl]+j[kr]-j[l]-j[r])*ux+(j[kl+2]+j[kr+2]-j[l+2]-j[r+2])*uz)/(.84*scale)
  const rest=cut.positions
  for(let i=0;i<cut.regions.length;i++){
    if(cut.regions[i]!=='skirt'&&cut.regions[i]!=='lining')continue
    const k=i*3,h=(waist-rest[k+1])/scale
    const x=rest[k]/scale,z=(rest[k+2]-ref.joints[hip+2])/scale
    const front=smooth((z+.086)/.156)
    const weight=smooth((h-.011)/.1)
    // Fold the rear allowance forward below the seat. The middle
    // section moves out around the hips before reaching the lap.
    const rear=Math.max(0,h-.261)
    const forward=mix(-.164+.16*(z+.13)+rear,.088+h*.83+.31*(z-.126),front)
    const depth=forward-.148
    const lap=.079-.18*depth+.070*(z-.117)
    const seat=-.143+Math.max(0,.279-h)
    const height=mix(seat,lap,front)
    const side=4*front*(1-front)
    const across=x+Math.sign(x)*side*Math.max(.004,.214-Math.abs(x))+sweep*Math.max(0,forward)
    p[k]=mix(p[k],j[hip]+scale*(ux*across-uz*forward),weight)
    p[k+1]=mix(p[k+1],j[hip+1]+scale*height,weight)
    p[k+2]=mix(p[k+2],j[hip+2]+scale*(ux*forward+uz*across),weight)
  }
}

// The hanging side folds give way when a wrist passes the hem. The normal
// contact pass alone can send adjacent vertices between different fingers.
// Compress the side sweep continuously around the palm before projection.
export function pose(cut,ref,frame,body,p){
  if(frame.seated)return seatedSkirt(cut,ref,frame,body,p)
  const joint=name=>3*body.jointNames.indexOf(name)
  for(const side of ['l','r']){
    const hand=joint('hand_'+side),elbow=joint('lowerarm_'+side),thigh=joint('thigh_'+side)
    if(hand<0||elbow<0||thigh<0)continue
    const sign=side==='l'?1:-1,j=frame.joints
    const x=sign*j[hand],y=j[hand+1],z=j[hand+2]
    const nearHip=smooth((x-.12)/.06)*smooth((.4-x)/.055)*smooth((j[thigh+1]+.35-y)/.1)
    if(!nearHip)continue
    const lower=sign*j[thigh]+.091
    for(let k=0;k<cut.regions.length;k++){
      if(cut.regions[k]!=='skirt'&&cut.regions[k]!=='lining')continue
      const i=k*3,r=p[i]*sign,dy=p[i+1]-y
      if(r<.09||dy<-.28||dy>.26)continue
      const t=smooth(dy/.19)
      const dz=p[i+2]-mix(z,j[elbow+2],t)
      const weight=nearHip*smooth((.175-abs(dz))/.115)*smooth((.28-abs(dy))/.09)
      if(!weight)continue
      const limit=Math.max(lower,mix(x-.031,sign*j[elbow]-.041,t))
      const start=limit-.071,over=r-start
      if(over<=0)continue
      p[i]-=sign*weight*(over-.071*Math.tanh(over/.071))
    }
  }
}
