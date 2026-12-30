// Vertical elastic foundations for a folded leg (metres, newtons).
// Rasterise opposing *triangles*, not vertex pairs: tessellation must not
// change the supported load. Lower and upper layers act in series.
const clamp=t=>Math.min(1,Math.max(0,t))
const fade=t=>{t=clamp(t);return t*t*(3-2*t)}
const pitch=.003

function raster(p,faces,field,lower,w,h,sign,z,far){
  field.fill(lower?-Infinity:Infinity)
  far?.fill(lower?Infinity:-Infinity)
  for(let k=0;k<faces.length;k+=3){
    const a=faces[k],b=faces[k+1],c=faces[k+2]
    const x=sign*p[a]/pitch-.5,y=(z-p[a+2])/pitch-.5
    const u=sign*p[b]/pitch-.5,v=(z-p[b+2])/pitch-.5
    const r=sign*p[c]/pitch-.5,s=(z-p[c+2])/pitch-.5
    const x0=Math.max(0,Math.ceil(Math.min(x,u,r))),x1=Math.min(w-1,Math.floor(Math.max(x,u,r)))
    const y0=Math.max(0,Math.ceil(Math.min(y,v,s))),y1=Math.min(h-1,Math.floor(Math.max(y,v,s)))
    const det=(u-x)*(s-y)-(r-x)*(v-y)
    if(x0>x1||y0>y1||Math.abs(det)<1e-9)continue
    for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){
      const l=((i-x)*(s-y)-(j-y)*(r-x))/det
      const m=((j-y)*(u-x)-(i-x)*(v-y))/det
      if(l< -1e-6||m< -1e-6||l+m>1.000001)continue
      const height=p[a+1]+l*(p[b+1]-p[a+1])+m*(p[c+1]-p[a+1])
      const q=j*w+i
      if(lower?height>field[q]:height<field[q])field[q]=height
      if(far&&(lower?height<far[q]:height>far[q]))far[q]=height
    }
  }
}

// The two faces meeting at the knee are a continuous skin, not an
// additional support. Fade in contact behind that fold.
function kneelPatch(lower,upper,w,h,length,compliance,braced,padding,stiffness){
  const rows=[]
  let calf=0,heel=0,area=0,depth=0
  for(let j=0;j<h;j++){
    const t=(j+.5)*pitch/length
    const gate=fade((t-.08)/.09),rear=fade((t-.82)/.12)
    // Bracing is independent of the fitted calf width. This illustrative
    // doubling of calf stiffness changes neither thigh nor heel material.
    // The fibular head and calcaneus leave less compressible cover
    // than the belly. Shift indentation to the opposing soft tissue.
    const belly=.26+.74*fade((t-.17)/.13)
    // An extra passive layer in series yields even if the muscle braces.
    // Do not soften the bony heel with the calf control.
    const tissue=(1-rear)*belly*((braced?.25:.50)+.28*padding),top=.58
    let force=0,plane=0,center=0,max=0,near=-Infinity,index,crest=-Infinity
    for(let i=0;i<w;i++){
      const q=j*w+i,d=lower[q]-upper[q]
      if(!gate)continue
      if(d>near){near=d;index=q}
      if(d<=0)continue
      // The thin pad at the heel bottoms out faster than the calf belly.
      // Local give matters most at first touch. The deeper support takes
      // over progressively; a soft setting cannot collapse the whole shin.
      const k=1+(stiffness-1)/(1+(d/.016)**2)
      const bottom=tissue/k+rear*.08
      const pressure=240000*d*(1+12*d)*(1+2.4*rear)/((bottom+top)*compliance)
      const load=pressure*pitch*pitch*gate
      force+=load
      const level=lower[q]-d*bottom/(bottom+top)
      plane+=load*level
      crest=Math.max(crest,level)
      center+=load*(i+.5)*pitch
      max=Math.max(max,d)
      area+=pitch*pitch
    }
    calf+=force*(1-rear)
    heel+=force*rear
    depth=Math.max(depth,max)
    // Initial contact at the steep fold or heel can fit between grid
    // samples. Extend the sheet, but never count the tolerance band
    // as a force or contact area.
    const guard=t<.23||t>.88?Math.max(0,pitch+near):0
    rows.push({force,guard,crest,plane:force?plane/force:guard?(lower[index]+upper[index])/2:0,
      center:force?center/force:guard?(index%w+.5)*pitch:0,max,rear})
  }
  return {calf,heel,area,depth,rows}
}

// Estimate how much of each projected section the separator would
// remove. Expand across the leg instead of simply erasing that volume.
function stretch(skin,far,row,w,y,dir){
  let whole=0,lost=0
  for(let q=row*w;q<(row+1)*w;q++){
    if(!Number.isFinite(skin[q]))continue
    const width=dir*(far[q]-skin[q])
    whole+=width
    lost+=Math.min(width,Math.max(0,dir*(y-skin[q])))
  }
  return Math.min(.55,lost/Math.max(.001,whole-lost))
}

// One shared separator through the pressure centroids. Smooth along
// the fold and continue the response beyond both ends of a contact.
function sheet(rows){
  const n=rows.length,out=[]
  let heel=0,load=0,rim=-Infinity
  for(const r of rows){
    heel+=r.force*r.rear*r.plane
    load+=r.force*r.rear
    if(r.rear>.9&&r.force)rim=Math.max(rim,r.crest)
  }
  for(let j=0;j<n;j++){
    let w=0,y=0,x=0,d=0,depth=0,rear=0,calf=0,thigh=0,edge=0
    for(let i=Math.max(0,j-8);i<=Math.min(n-1,j+8);i++){
      const r=rows[i],k=1-Math.abs(j-i)/9
      if(!r.force&&!r.guard)continue
      w+=k;y+=k*r.plane;x+=k*r.center;rear+=k*r.rear
      edge=Math.max(edge,fade(k*1.5))
      if(r.force){calf+=k*r.calf;thigh+=k*r.thigh}
      const gap=r.guard||r.max
      d+=k*gap;depth=Math.max(depth,k*gap)
    }
    if(!w){out.push(null);continue}
    const strength=load?rear/w:0
    // Don't let averaging the sloping sole flatten the bony heel.
    out.push({y:strength?y/w+(Math.max(rim-.002,heel/load)-y/w)*strength:y/w,x:x/w,
      depth:Math.min(d/w,depth),rear:rear/w,edge,spread:[calf/9,thigh/9]})
  }
  return out
}

// Suppress heel relief in the last grid pitch before contact. The
// load-weighted separator can jump when the first row takes weight;
// sample the facing skin directly and fade to zero at empty cells.
function reliefMask(upper,w,x,y,j,t){
  const i=Math.floor(x),s=x-i
  function row(r){
    if(r<0||r*w>=upper.length)return 0
    const q=r*w+i
    const a=i<0?0:fade(1-(upper[q]-y)/pitch)
    const b=i+1>=w?0:fade(1-(upper[q+1]-y)/pitch)
    return a+(b-a)*s
  }
  return (1-t)*row(j)+t*row(j+1)
}

function compress(p,vertices,sign,z,patch,seatMask,upper,w){
  const line=sheet(patch.rows)
  const peak=[0,0]
  for(let part=0;part<2;part++){
    const direction=part?1:-1
    for(const k of vertices[part]){
      const u=(z-p[k+2])/pitch-.5,j=Math.floor(u),t=u-j
      if(!part&&seatMask){
        const col=sign*p[k]/pitch-.5
        if(col>=-1&&col<w)seatMask[k/3]=reliefMask(upper,w,col,p[k+1],j,t)
      }
      const a=line[j],b=line[j+1]
      if(!a||!b)continue
      const y=a.y+(b.y-a.y)*t,x=a.x+(b.x-a.x)*t
      const depth=a.depth+(b.depth-a.depth)*t
      const dx=sign*p[k]-x,dist=(p[k+1]-y)*direction
      const rear=a.rear+(b.rear-a.rear)*t
      const activation=(a.edge+(b.edge-a.edge)*t)*(1-rear*fade((Math.abs(dx)-.043)/.04))
      const radius=Math.max(.0001,Math.min(.008,depth*.2))
      // Rounded join at the sides, almost flat at the interface.
      const dent=Math.max(0,-dist)+radius*Math.log1p(Math.exp(-Math.abs(dist)/radius))
      const movement=Math.min(depth*2.4,dent+Math.min(.00045,depth)*fade(1-dist/.006))*activation
      p[k+1]=Math.max(0,p[k+1]+direction*movement)
      peak[part]=Math.max(peak[part],movement)
      const gain=a.spread[part]+(b.spread[part]-a.spread[part])*t
      // The distal cortex and the front of the thigh should not flare
      // with the soft tissue; compensate for the tapered displacement.
      const lateral=fade(1-Math.max(0,dist-.018)/(part?.149:.095))*(1-.65*rear)*(part?1.48:1.17)
      p[k]+=sign*lateral*gain*dx*fade(Math.abs(p[k])/.06)
    }
  }
  patch.lowerPeak=peak[0];patch.upperPeak=peak[1]
}

export function bindKneel(body,rest,side){
  const sign=side==='l'?1:-1
  const padding=rest.calfPadding?.[side==='l'?0:1]??0
  const joint=name=>3*body.jointNames.indexOf(name+'_'+side)
  const knee=joint('calf'),ankle=joint('foot'),hip=joint('thigh')
  const {anchor,triangles}=body,base=rest.positions
  const segments=new Int8Array(base.length/3)
  const faces=[[],[]],vertices=[[],[]]
  for(let k=0;k<base.length;k+=3){
    if(Math.abs(anchor[k])>.25||anchor[k+1]>1.09||sign*base[k]<-.025)continue
    const part=base[k+1]>rest.joints[knee+1]?1:0
    segments[k/3]=1+part
    if(sign*base[k]>0)vertices[part].push(k)
  }
  for(let i=0;i<triangles.length;i+=3){
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2],n=segments[a]
    if(n&&n===segments[b]&&n===segments[c])faces[n-1].push(3*a,3*b,3*c)
  }
  const length=Math.hypot(rest.joints[knee+1]-rest.joints[ankle+1],rest.joints[knee+2]-rest.joints[ankle+2])
  const w=Math.ceil((Math.abs(rest.joints[hip])+length*.55)/pitch),h=Math.ceil(1.28*length/pitch)
  const lower=new Float32Array(w*h),upper=new Float32Array(w*h)
  const shin=new Float32Array(w*h),quad=new Float32Array(w*h)
  return function contact({positions:p,joints,seatMask},compliance=1,apply=false,braced=false,stiffness=1){
    const z=joints[knee+2]
    raster(p,faces[0],lower,true,w,h,sign,z,apply?shin:null)
    raster(p,faces[1],upper,false,w,h,sign,z,apply?quad:null)
    const patch=kneelPatch(lower,upper,w,h,length,compliance,braced,padding,stiffness)
    if(apply){
      for(const [j,r] of patch.rows.entries())if(r.force){
        // A tilted strip can already cross its mean plane at first
        // touch. Bring in lateral spread over one cell of indentation.
        const blend=fade(r.max/pitch)
        r.calf=blend*stretch(lower,shin,j,w,r.plane,-1)
        r.thigh=blend*stretch(upper,quad,j,w,r.plane,1)
      }
      compress(p,vertices,sign,z,patch,seatMask,upper,w)
    }
    return patch
  }
}
