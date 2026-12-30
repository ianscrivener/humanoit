import {calfTransmission,legValue} from './foot-response.js'

// A cached drive already includes transmission. In a held pose there
// may be no drive: preserve the contours but clear all previous tension.
export function updateCalfRelief(uniforms,frame){
  for(let i=0;i<2;i++){
    const d=frame.calfMotion?.[i]?.drive
    const side=i?'right':'left',scale=.01*calfTransmission(frame.rest,i)
    const amount=id=>scale*legValue(frame.digits,side,id)
    const gain=d?.response??amount('calfResponse')
    const force=uniforms.calfForce.value[i],fit=uniforms.calfFit.value[i]
    const surface=uniforms.calfSurface.value[i]
    const contours=uniforms.calfContours.value[i]
    contours.set(amount('calfDefinition'),amount('shinMuscles'),amount('achillesTransition'))
    const offset=(gain||contours.lengthSq())?frame.rest?.calfOffsets?.[i]:null
    force.set(d?.medial??0,d?.lateralHead??0,d?.soleus??0,d?.achilles??0).multiplyScalar(gain)
    uniforms.calfTravel.value[i].set(d?.medialTravel??0,d?.lateralTravel??0,d?.soleusTravel??0).multiplyScalar(gain)
    fit.set(offset?.medial??0,offset?.lateral??0,offset?.soleus??0,gain*(d?.anterior??0))
    surface.set(gain,gain*(d?.lateral??0),gain?(d?.slide??0):0,gain*(d?.reach??0))
  }
}

export const calfGLSL=`
uniform vec4 calfForce[2],calfFit[2],calfSurface[2];
uniform vec3 calfContours[2],calfTravel[2];
float calfBell(float x){return exp(-x*x);}
// A low, branching vein follows the inner ankle. Lose the finest
// tributary before it would flicker on a silhouette or in a long shot.
float calfVein(float a,float b,float t,float pixel){
  float inner=1.-smoothstep(-.87,-.43,a);
  float path=.34-.79*t+.067*sin(16.*t)+.024*sin(43.*t);
  float trunk=calfBell((b-path)/.082)*calfBell((t-.32)/.26);
  float branch=calfBell((b-path+1.36*(t-.328))/.054)*calfBell((t-.47)/.094);
  return inner*max(trunk,.68*branch*(1.-smoothstep(.002,.005,pixel)));
}

// The mesh carries the silhouette. Return residual height (metres) and
// the fraction of that relief to keep in the broad skin lighting.
vec2 calfSkin(inout SkinSample skin,vec3 p){
  float pixel=length(fwidth(p));
  if(p.y<.095||p.y>.45)return vec2(0.);
  int side=p.x>0.?0:1;
  vec4 motion=calfSurface[side];
  vec3 contour=calfContours[side];
  float gain=max(motion.x,max(contour.x,max(contour.y,contour.z)));
  if(gain<=0.)return vec2(0.);
  vec4 load=calfForce[side],fit=calfFit[side];
  float t=(p.y-.08)/.39;
  float fade=smoothstep(.04,.19,t)*(1.-smoothstep(.81,.94,t));
  vec2 q=vec2(abs(p.x)-.13+.04*(p.y-.08),p.z+.007+.04*(p.y-.22));
  vec2 dir=q/max(.005,length(q));
  float a=dir.x-.14*dir.y,b=dir.y+.14*dir.x;
  float back=1.-smoothstep(-.62,-.12,b);
  float outer=smoothstep(-.2,.2,a);
  float fine=1.-smoothstep(.003,.009,pixel);

  // Follow the sweep in surfaceModes. Only the free middle of the
  // groove travels with shortening; its ends stay anchored.
  vec3 travel=calfTravel[side];
  float slide=mix(travel.x,travel.y,outer);
  float sweep=t-.023*motion.z*calfBell((t-.62)/.16)-.56*slide*calfBell((t-.47)/.18);
  float split=a-.045+.26*(t-.68);
  float border=sweep-mix(.41+fit.x,.48+fit.y,outer)-.23*a*a;
  vec3 shape=.38*motion.x+.58*contour;
  float head=shape.x+.86*mix(load.x,load.y,outer);
  float cleft=calfBell(split/.125)*calfBell((sweep-.706)/.176);
  float lip=calfBell((abs(a)-.63)/.324);
  float join=lip*(.55*calfBell((border-.062)/.071)-.84*calfBell(border/.055));
  float fan=t-.17-fit.z-.58*travel.z*calfBell((t-.23)/.155);
  float cord=abs(a+.023);
  float sheet=calfBell((fan-.067)/.173);
  float gutter=calfBell((cord-.32-.95*fan)/.135);
  float tendon=sheet*(.66*calfBell(cord/(.17+.7*max(fan,0.)))-gutter);
  float sole=calfBell((fan-.186)/.14)*calfBell((cord-.42-1.22*fan)/.149);
  float height=back*(head*(join-1.18*cleft)+(.84*shape.z+load.w)*tendon
    +(.74*shape.x+.88*load.z)*sole);

  // Different drivers on the two sides of the tibia. The outer track
  // turns behind the ankle; the anterior tendon passes in front of it.
  float lateral=smoothstep(.47,.89,a)*calfBell((t-.426)/.278);
  float track=b-.33*(t-.48)+.18*calfBell((t-.143)/.137);
  float sideRidge=calfBell((track+.08)/.237)-.95*calfBell((track+.36)/.153);
  float front=smoothstep(.3,.82,b)*calfBell((t-.36)/.306);
  float shin=a-.015-.43*smoothstep(.05,.64,t);
  float ridge=calfBell(shin/.148)-.70*calfBell((shin+.24)/.14);
  height+=(shape.y+motion.y)*lateral*sideRidge+(.86*shape.y+fit.w)*front*ridge;
  float ankle=calfBell((t-.147)/.108);
  float turn=track+.22+.22*ankle;
  float pair=calfBell(turn/.094)-.65*calfBell((turn-.139)/.079);
  height+=fine*ankle*smoothstep(.54,.86,a)*(.71*shape.z+.56*motion.y)*pair;
  float fold=calfBell((t-.121-.055*a*a+.023*a)/.012)*front;
  float vein=calfVein(a,b,t,pixel)*fine*max(motion.x,contour.z);
  height+=.27*vein-.31*fold*fine*motion.w;

  // Subsurface tint and a tighter highlight on stretched skin, not
  // painted shadows. Fade into the existing finish around the ankle.
  float taut=load.w*back*sheet+fit.w*front+motion.y*lateral;
  float flush=back*mix(load.x,load.y,outer)*calfBell((sweep-.664)/.185);
  // Reuse the two filtered skin samples from the instep. Suppress
  // the overlap instead of applying two finishes across the ankle.
  float grain=clamp(2.4*skin.variation.x,-1.,1.);
  float variation=clamp(.73*grain+1.18*skin.variation.y,-1.,1.);
  float finish=gain*smoothstep(.14,.21,p.y);
  skin.pigment*=exp(fade*(vec3(-.089,-.028,-.012)*vein
    +vec3(.034,-.025,-.03)*flush+vec3(.022,.032,.039)*taut
    +vec3(.038,.054,.059)*variation*finish));
  skin.rough=clamp(skin.rough+fade*(finish*(.032*grain-.032)-.037*taut-.019*flush),.1,.96);
  return vec2(.001*fade*height,fade*gain);
}
`
