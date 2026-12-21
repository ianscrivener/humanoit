import {sat,smooth} from './surface.js'

// Estimate how much of the sky is hidden by nearby skin in the posed
// socket. Two rings are enough to catch a compressed fold or lid roll.
// Use the actual triangle winding for normals, even under a hooded lid.
export function periocular(data,finish){
  const {anchor,triangles,topology:{offsets,neighbors}}=data
  const tint=finish.tint.slice(),points=new Map()
  function neighborhood(i,ids){
    for(let k=offsets[i];k<offsets[i+1];k++)ids.add(neighbors[k])
  }
  for(let i=0;i<anchor.length;i+=3){
    const x=Math.abs(anchor[i])*1000-32,y=anchor[i+1]*1000-1608
    if(Math.abs(x)>25||Math.abs(y)>20||anchor[i+2]<.075)continue
    const mask=smooth(1.09,.43,(x/24)**2+(y/18)**2)*smooth(.075,.092,anchor[i+2])
    if(mask<=0)continue
    const ids=new Set()
    neighborhood(i/3,ids)
    for(const j of [...ids])neighborhood(j,ids)
    ids.delete(i/3)
    points.set(i,{i,mask,fan:[],samples:Array.from(ids,j=>3*j)})
  }
  for(let k=0;k<triangles.length;k+=3)for(let a=0;a<3;a++){
    const row=points.get(3*triangles[k+a])
    if(row)row.fan.push(3*triangles[k+(a+1)%3],3*triangles[k+(a+2)%3])
  }
  const rows=[...points.values()]
  let previous
  function update(head,dirty){
    const p=head?.anchor??anchor
    if(previous===p&&!dirty)return false
    previous=p
    if(dirty)tint.set(finish.tint)
    for(const {i,fan,samples,mask} of rows){
      let nx=0,ny=0,nz=0
      const x=p[i],y=p[i+1],z=p[i+2]
      for(let k=0;k<fan.length;k+=2){
        const a=fan[k],b=fan[k+1]
        const ax=p[a]-x,ay=p[a+1]-y,az=p[a+2]-z
        const bx=p[b]-x,by=p[b+1]-y,bz=p[b+2]-z
        nx+=ay*bz-az*by;ny+=az*bx-ax*bz;nz+=ax*by-ay*bx
      }
      let horizon=0
      const length=Math.max(1e-12,Math.sqrt(nx*nx+ny*ny+nz*nz))
      for(const j of samples){
        const dx=p[j]-x,dy=p[j+1]-y,dz=p[j+2]-z
        const d=Math.sqrt(dx*dx+dy*dy+dz*dz+1e-10)
        horizon+=Math.max(0,(nx*dx+ny*dy+nz*dz)/(length*d)-.035)
      }
      const shade=mask*sat(3.15*horizon/Math.max(1,samples.length))
      tint[i]=finish.tint[i]*(1-.52*shade)
      tint[i+1]=finish.tint[i+1]*(1-.68*shade)
      tint[i+2]=finish.tint[i+2]*(1-.63*shade)
    }
    return true
  }
  return {tint,update}
}

// Fine bands live on the neutral skin, so the same tissue stays glossy
// as the lower lid lifts. Widths and distances here are millimetres.
export const lidGLSL=`
uniform vec2 eyeClosure;
uniform float lashShadow;
float lidBand(float distanceToRim,float width){
  float q=distanceToRim/width;
  return exp(-q*q);
}
float lowerMargin(float x){
  float dx=x-34.;
  return 2.39+dx*dx*(.019+.002*smoothstep(35.,43.,x))-.34*(1.-smoothstep(23.,30.,x));
}
float wetMargin(vec3 p){
  float x=abs(p.x)*1000.,y=p.y*1000.-1600.;
  if(x<20.||x>46.||y<1.||y>9.||p.z<.094)return 0.;
  float line=lowerMargin(x)+.71;
  return lidBand(y-line,.45)*smoothstep(20.,25.,x)*(1.-smoothstep(42.,46.,x));
}
vec3 lidColour(vec3 p,vec4 detail){
  float x=abs(p.x)*1000.,y=p.y*1000.-1600.;
  if(x<18.||x>49.||y< -8.||y>22.||p.z<.086)return vec3(1.);
  float span=smoothstep(18.,25.,x)*(1.-smoothstep(42.,49.,x));
  float dx=x-33.;
  float upper=y-(13.4-.029*dx*dx+.024*dx);
  float lower=lowerMargin(x)-y;
  float grain=(detail.g-.5)*.39+(detail.a-.5)*.15;
  float roots=lidBand(upper-.19,.88)*(.86+.32*detail.g);
  // The upper skin turns back on itself over the tarsal plate.
  // Carry a soft contact shadow up onto the visible lip of that fold.
  float ridge=upper-4.07-.045*dx+grain;
  float fold=lidBand(ridge,.86)+.26*lidBand(ridge-1.1,1.28);
  float roll=lidBand(lower-2.56-.045*dx+grain,.96);
  float crease=lidBand(lower-3.76-.063*dx+grain,.32);
  float lashes=lidBand(lower-.32,.54)*smoothstep(23.,40.,x);
  // The fold flattens as the upper lid unrolls during a blink.
  float openLid=1.-smoothstep(.08,.97,p.x>0.?eyeClosure.x:eyeClosure.y);
  vec3 shadow=vec3(.87,1.13,1.06)*(lashShadow*(2.25*roots+.44*lashes)+(.055+.695*openLid)*fold+.14*crease);
  return exp(span*(vec3(.096,.061,.048)*roll-shadow));
}
`
