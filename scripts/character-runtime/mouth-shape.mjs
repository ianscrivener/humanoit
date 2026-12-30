// Construct the soft tissues in the same millimetre frame as buildDentition.
// The poles have one vertex each. Closed rings do not double up at a UV seam.
// V is a tissue/pressure mask, not a lookup into a mouth texture.
const {PI,cos,sin,exp}=Math
function ease(t){
  const s=Math.max(0,Math.min(1,t))
  return s*s*(3-2*s)
}

// Cubic sections from the floor of the mouth to the tip. Each station
// describes depth, half-width, height of the dorsum and the underside.
// The spacing along the axis tightens towards the two rounded ends.
const profile=[
  [49,0,-4,-4],[51,8,4,-12],[57,14,7.5,-15],[66,17.8,11.5,-14],
  [76,18.8,14.9,-11],[85,18.2,16.1,-10],[94,15.3,13.6,-7.2],
  [101,12.3,9.5,-4],[106,9.3,6.7,-2.2],[109.9,6,5.1,-.7],[111.3,0,2.3,2.3]
]
function section(u){
  const i=Math.floor(u),t=u-i
  const a=profile[Math.max(0,i-1)],b=profile[i],c=profile[i+1],d=profile[Math.min(profile.length-1,i+2)]
  return b.map((x,j)=>{
    const y=c[j],m=i===0?(j===0?0:y-x):(y-a[j])*.5
    const n=i===profile.length-2?(j===0?0:y-x):(d[j]-x)*.5
    return x+(y-x)*ease(t)+t*(1-t)*(m*(1-t)-n*t)
  })
}

export function generateMouth(){
  const positions=[],uv=[],triangles=[]
  function point(x,y,z,u,v){
    positions.push(x*.001,1.536+y*.001,z*.001)
    uv.push(u,v)
  }
  function sweep(n,m,sample,closed){
    const pole=positions.length/3
    sample(0,0)
    for(let i=1;i<=m;i++){
      const start=positions.length/3
      for(let j=0;j<n;j++){
        sample(i/(m+1),j/n)
        const a=start+j,b=start+(j+1)%n
        if(i===1)triangles.push(pole,a,b)
        else if((i+j)%2)triangles.push(a-n,a,b-n,b-n,a,b)
        else triangles.push(a-n,a,b,a-n,b,b-n)
        if(i===m&&closed)triangles.push(a,start+n,b)
      }
    }
    if(closed)sample(1,0)
  }
  // Preserve the 959 oral slots of existing face projects. These are new
  // surfaces, with no vertex correspondence required inside the mouth.
  sweep(30,26,(t,u)=>{
    const [z,r,top,bottom]=t===1?profile.at(-1):section(t*(profile.length-1))
    const s=sin(u*2*PI),c=cos(u*2*PI)
    const x=r*s,free=sin(PI*t)
    const groove=exp(-((x/3.1)**2))*ease((z-66)/17)*ease((110-z)/10)
    const y=(top+bottom)*.5+(top-bottom)*.5*c*(1+.08*s*s)
      -.78*groove*Math.max(c,0)+.17*free*s*sin(.21*z)
    point(x+.16*free*sin(.16*z),y,z,.5+.48*x/21,.32+.22*ease((z-61)/34))
  },true)
  const tongueCount=positions.length/3
  // Concave posterior lining, with a high palate and a shallow floor.
  // Turn the winding inward. The open rim ends behind the crowns.
  const wall=triangles.length
  sweep(22,8,(t,u)=>{
    const s=sin(u*2*PI),c=cos(u*2*PI),r=sin(.54*PI*t)
    const z=39+(1-cos(PI*.5*t))*(62+14*c*c)
    const x=24*r*s*(1+.14*c*c)
    const y=23*r*c*(1+.17*s*s)-2.5+1.5*r
    point(x,y,z,.5+.47*x/25,.08+.19*t)
  },false)
  for(let i=wall;i<triangles.length;i+=3){
    const a=triangles[i]
    triangles[i]=triangles[i+1]
    triangles[i+1]=a
  }
  return {positions:Float32Array.from(positions),uv:Float32Array.from(uv),
    triangles:Uint16Array.from(triangles),tongueCount}
}
