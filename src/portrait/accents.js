import {lashTop,lashBottom} from './pigment.js'
import {smooth,bell,spot,sat} from './surface.js'
import {browTint} from './brows.js'

// Evaluate cosmetic masks on the unposed template so they stay attached to
// the skin through changes of identity, closed lids and facial expressions.
export const accents=[
  {group:'Eyes',id:'liner',label:'Upper liner'},
  {group:'Eyes',id:'lidShade',label:'Lid shadow'},
  {group:'Brows',id:'browFill',label:'Brow fill'},
  {group:'Skin',id:'smileShade',label:'Smile crease'},
  {group:'Lips',id:'lipDepth',label:'Inner lip shading'},
  {group:'Skin',id:'jawContour',label:'Jaw contour'},
  {group:'Skin',id:'cheekWarmth',label:'Cheek tint'},
  {group:'Lips',id:'lowerLipShade',label:'Below lip shadow'},
  {group:'Eyes',id:'linerWing',label:'Liner wing'}
]
export function createAccents(anchor,pigment){
  const masks=[],arches=[]
  function line(x,y,z,path,dy,ry,rz){
    let best=0
    for(let j=1;j<path.length;j++){
      const i=path[j-1]*3,k=path[j]*3
      const t=sat((x*.001-anchor[i])/(anchor[k]-anchor[i]))
      const at=d=>1000*((1-t)*anchor[i+d]+t*anchor[k+d])
      const d=((x-at(0))/2)**2+((y+1600-at(1)-dy)/ry)**2+((z-at(2))/rz)**2
      best=Math.max(best,Math.exp(-d))
    }
    return best
  }
  // The wing leaves the upper lash line at the outer corner and rises
  // toward the temple, fading as it thins. The tint is stored per vertex, so
  // the stroke stays wide enough to span the mesh there without steps.
  const outer=3*lashTop.reduce((a,b)=>Math.abs(anchor[3*a])>Math.abs(anchor[3*b])?a:b)
  const cornerX=Math.abs(anchor[outer]*1000),cornerY=anchor[outer+1]*1000-1600+.57
  for(let i=0;i<24049*3;i+=3){
    const x=Math.abs(anchor[i]*1000),y=anchor[i+1]*1000-1600,z=anchor[i+2]*1000
    if(z>45&&x<69&&x>4&&y>8&&y<43)arches.push([i,x,y,Math.sign(anchor[i])])
    if(z<5||x>80||y>39||y< -140)continue
    // Cosmetic contour sits below the same oblique edge as jawBorder.
    // Feather into the upper neck, leaving the rim and central chin clear.
    const below=-y-52-.47*z
    const jaw=smooth(-18,6,below)*bell((below-10)/19)*smooth(17,41,z)*smooth(111,87,z)*smooth(4,27,x)*smooth(75,64,x)
    const warmth=spot(x,y,41,-22,23,16)*smooth(64,100,z)
    const chin=spot(x,y,1,-78,15,5)*smooth(101,117,z)
    if(z<76||x>63||y< -80){
      if(Math.max(jaw,warmth,chin)>.001)masks.push([i,0,0,0,0,0,jaw,warmth,chin,0])
      continue
    }
    const eye=x>12&&x<54&&y> -4&&y<20
    const liner=eye?Math.max(line(x,y,z,lashTop,.57,1.82,2.8),.45*line(x,y,z,lashBottom,-.05,.92,2.2)*smooth(24,46,x)):0
    const shadow=eye?Math.max(line(x,y,z,lashTop,2.8,4,4),.55*line(x,y,z,lashBottom,-2,2.2,4)):0
    const t=(x-12)/43
    const brow=bell((y-23.5-4.2*Math.sin(3*t)+3.4*t**5)/3.2)*smooth(-.08,.1,t)*smooth(1.1,.78,t)
    const crease=spot(x,y,29,-60,3.3,6.3)+.68*spot(x+.56*(y+54),y,26,-54,2.65,7)
    const lip=bell((y+63.7+.026*x)/4.2)*smooth(26,20,x)*smooth(108,116,z)
    const along=sat((x-cornerX)/12)
    const wing=(1-.6*along)*bell((y-cornerY-.5*(x-cornerX))/(2.2-.6*along))*smooth(cornerX-2.5,cornerX,x)*smooth(cornerX+12.5,cornerX+4.8,x)
    if(Math.max(liner,shadow,brow,crease,lip,jaw,warmth,chin,wing)>.001)masks.push([i,liner,shadow,brow,crease,lip,jaw,warmth,chin,wing])
  }
  const tint=pigment.tint.slice()
  let last
  function update(options,dirty,style){
    const values=accents.map(k=>sat((options[k.id]||0)*.01))
    const [a,b,c,d,e,f,g,h,flick]=values
    const key=values.join('/')+'/'+style.key
    if(key===last&&!dirty)return false
    last=key
    tint.set(pigment.tint)
    for(const [i,line,shadow,brow,crease,lip,jaw,warmth,chin,wing] of masks){
      const ink=Math.exp(-6.8*a*line-5*flick*wing-2.35*c*brow*(1-style.strength))
      const contour=b*shadow+d*crease+.53*chin*h
      const sculpt=jaw*f
      tint[i]*=Math.exp(-.55*sculpt)
      tint[i+1]*=Math.exp(-.89*sculpt)
      tint[i+2]*=Math.exp(-1.04*sculpt)
      tint[i]*=ink*Math.exp(-.85*contour-.48*lip*e+.11*warmth*g)
      tint[i+1]*=ink*Math.exp(-1.55*contour-1.76*lip*e-.34*warmth*g)
      tint[i+2]*=ink*Math.exp(-1.35*contour-1.08*lip*e-.18*warmth*g)
    }
    // The fitted fibers supply their own coverage. Cosmetic fill remains
    // editable even on a shaved brow, and leaves no shadow when turned off.
    if(style.strength&&(!style.fidelity||c)){
      const strength=style.strength*((style.fidelity?0:1.34*sat(style.density/68))+2.55*c)
      for(const [i,x,y,side] of arches){
        const dye=browTint(x,y,side,style)*strength
        tint[i]*=Math.exp(-.89*dye)
        tint[i+1]*=Math.exp(-dye)
        tint[i+2]*=Math.exp(-1.01*dye)
      }
    }
    return true
  }
  return {tint,update}
}
