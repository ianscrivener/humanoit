import {hairline} from '../portrait/scalp.js'
import {smooth,random} from '../portrait/surface.js'

export const shortCuts={sidePart:'Short side part',crew:'Crew cut',buzz:'Buzz cut',slickBack:'Slicked back'}

// Sample actual follicles over the full scalp. Long haircut generators can
// spread followers over several centimetres, more than the length of a buzz
// cut. Here every follower has a root binding and grows in its tangent plane.
export function shortCut(cut,guides,points){
  const {sin,cos,PI,hypot,abs}=Math
  const rand=random(74231),stride=points*3,count=20000
  const fibers=new Float32Array(count*stride)
  const buzz=cut==='buzz',crew=cut==='crew',part=cut==='sidePart'
  let i=0
  while(i<count){
    const a=PI*(2*rand()-1),y=rand()*1.76-.76
    const ear=smooth(1.29,1.39,abs(a))*(1-smooth(1.85,1.99,abs(a)))
    const b=Math.asin(y),edge=b-hairline(a,true)-.094*ear
    if(edge<.035*(rand()-.4))continue
    const x=sin(a)*cos(b),z=cos(a)*cos(b)
    // Keep a shallow taper at the nape and temples and blend the longer
    // crown into the sides. The part runs back from the left temple.
    const crown=smooth(.41,.86,y+.21*z),front=smooth(.08,.8,z)
    // Reserve more roots for the temples, where short strands can’t
    // borrow coverage from the fringe or nape.
    const temple=smooth(.46,.83,abs(x))*(1-smooth(.15,.63,y))
    if(rand()>.55+.45*temple)continue
    const taper=.50+.5*smooth(0,.24,edge),spread=.78+rand()*.38
    const split=x+.32+.12*z
    const sweep=part?(split>0?1:-1)*crown:0
    const wave=.1*sin(19*x+4*z)+(.08+.33*temple)*(rand()-.5)
    // Comb up and over the forehead, then down around the back.
    let dx=sweep*(1+.67*front)+wave,dy=z-.87*(1-crown),dz=-y-.29
    const dot=x*dx+y*dy+z*dz
    dx-=dot*x;dy-=dot*y;dz-=dot*z
    const norm=hypot(dx,dy,dz)||1
    const length=spread*taper*(buzz?10+4*crown:crew?13+4*crown:
      part?15+38*crown+13*front:23+54*crown+13*front)
    const lift=spread*taper*(buzz?4+2*crown:crew?5+18*crown+6*front:
      part?5+7*crown+7*front:6+6*crown+8*front)
    const turn=(rand()-.5)*(buzz||crew ? 3.6 : .9)
    for(let j=0;j<points;j++){
      const t=j/(points-1),k=i*stride+3*j
      const arc=t*length/100,rise=lift*t*(1+(buzz||crew ? .27 : 1.8)*(1-t))
      const radial=(100+rise)*cos(arc)/1000,travel=.1*sin(arc)/norm,curl=.001*turn*sin(t*PI)
      fibers[k]=x*radial+dx*travel+curl*z
      fibers[k+1]=1.61+y*radial+dy*travel
      fibers[k+2]=.01+z*radial+dz*travel-curl*x
    }
    i++
  }
  return {src:fibers.slice(0,guides*stride),fibers,short:true}
}
