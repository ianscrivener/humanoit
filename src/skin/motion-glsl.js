// The face chart is fixed to the same unposed points as the pores. Each
// crease follows a tapered quadratic arc in millimetres. The Gaussian's
// analytic derivative gives a signed slope on both banks, without relying
// on a fixed texture size or a screen-space derivative of a narrow groove.
export const motionGLSL=`
uniform vec4 skinMotionGain,motionUpperL,motionUpperR,motionLowerL,motionLowerR;
uniform int skinMotionView;
uniform vec2 motionDepress;
struct SkinMotion {
  vec3 colorDelta;
  vec2 slope;
  float mask;
  float inspect;
};
void motionFold(inout vec3 folds,vec2 q,vec2 center,vec2 arc,vec2 radius,float amount,float footprint,bool vertical){
  vec2 local=q-center;
  if(vertical)local=local.yx;
  float t=local.x;
  float d=local.y-t*(arc.x+arc.y*t);
  float width2=radius.y*radius.y+.17*footprint*footprint;
  float along=t/(radius.x*radius.x);
  float across=d/width2;
  float core=amount*exp(-t*along-d*across)*radius.y*inversesqrt(width2);
  vec2 gradient=vec2(along-across*(arc.x+2.*arc.y*t),across);
  folds.xy-=2.*core*radius.y*(vertical?gradient.yx:gradient);
  folds.z+=core;
}
// Keep the fine lines at rest independent of motion gain. Reuse the
// neutral chart and curve families so a moving fold deepens where the
// resting line already turns under the light.
void foreheadFolds(inout vec3 f,vec2 q,float strength,float footprint){
  motionFold(f,q,vec2(19.,31.7),vec2(.021,-.007),vec2(19.,.51),.206*strength,footprint,false);
  motionFold(f,q,vec2(17.,39.),vec2(.053,-.007),vec2(23.,.68),.24*strength,footprint,false);
  motionFold(f,q,vec2(14.,47.4),vec2(-.032,-.003),vec2(19.,.47),.145*strength,footprint,false);
}
void orbitalFolds(inout vec3 f,vec2 q,float strength,float footprint){
  // Split short secondary branches away from the primary fan. Stop them
  // outside the wet margin, where a steep normal would flash like a tear.
  motionFold(f,q,vec2(53.,8.7),vec2(.32,.008),vec2(6.4,.48),.145*strength,footprint,false);
  motionFold(f,q,vec2(54.,5.5),vec2(-.065,-.009),vec2(7.8,.52),.22*strength,footprint,false);
  motionFold(f,q,vec2(52.,2.6),vec2(-.42,-.011),vec2(6.7,.54),.19*strength,footprint,false);
  motionFold(f,q,vec2(55.,-.8),vec2(-.31,.014),vec2(4.7,.38),.105*strength,footprint,false);
  motionFold(f,q,vec2(34.,-3.2),vec2(.045,.019),vec2(11.,.52),.19*strength,footprint,false);
  motionFold(f,q,vec2(39.,-6.4),vec2(.22,.017),vec2(7.6,.42),.13*strength,footprint,false);
  motionFold(f,q,vec2(27.,-6.2),vec2(-.31,.015),vec2(4.3,.32),.093*strength,footprint,false);
}
void restFolds(inout SkinSample tissue,vec2 q,float amount,float footprint,float lateral){
  if(amount<=0.)return;
  vec3 f=vec3(0.);
  if(q.y>17.){
    // A resting crease fades into the skin between folds. Keep the same
    // arc as the raised brow, allowing muscle tension to close the gaps.
    float bridge=smoothstep(1.,13.,q.x);
    foreheadFolds(f,q,mix(.31,.81,bridge),footprint);
    motionFold(f,q,vec2(24.,35.8),vec2(.18,-.009),vec2(9.,.43),.119,footprint,false);
    motionFold(f,q,vec2(17.,51.3),vec2(-.06,-.008),vec2(12.,.48),.092,footprint,false);
  }
  if(q.y> -28.&&q.y<29.){
    orbitalFolds(f,q,1.27,footprint);
    motionFold(f,q,vec2(45.,-8.7),vec2(.39,.024),vec2(5.8,.46),.14,footprint,false);
    motionFold(f,q,vec2(44.,-10.5),vec2(.22,.012),vec2(3.4,.28),.081,footprint,false);
    motionFold(f,q,vec2(57.,-5.),vec2(-.54,-.006),vec2(5.7,.46),.135,footprint,false);
    motionFold(f,q,vec2(51.,-3.),vec2(-.91,.036),vec2(2.8,.36),.09,footprint,false);
    motionFold(f,q,vec2(28.,-9.4),vec2(-.18,.034),vec2(4.4,.39),.089,footprint,false);
  }
  motionFold(f,q,vec2(5.,17.),vec2(.16,.009),vec2(8.,.8),.17,footprint,true);
  motionFold(f,q,vec2(8.,13.),vec2(.33,.01),vec2(5.,.48),.092,footprint,true);
  motionFold(f,q,vec2(25.,-46.),vec2(-.51,-.009),vec2(14.,.85),.19,footprint,true);
  motionFold(f,q,vec2(26.,-68.),vec2(-.14,-.014),vec2(6.,.62),.15,footprint,true);
  float weather=clamp(.94+1.2*tissue.variation.x+.65*tissue.variation.y
    +.18*sin(.36*q.x*lateral+.73*q.y),.16,1.36);
  f*=amount*weather;
  tissue.relief.slope.xy-=f.xy*vec2(lateral,1.)*.66*skinSpecks.y;
  tissue.pigment*=exp(-f.z*vec3(1.09,1.24,1.27));
  tissue.rough=min(.98,tissue.rough+.19*f.z);
  tissue.oil*=1.-clamp(.45*f.z,0.,.5);
}
bool inspectPlacement(){
  return skinMotionGain.z>0.&&skinMotionGain.w==0.&&skinMotionView>=2&&skinMotionView<=6;
}
SkinMotion moveSkin(inout SkinSample tissue,vec3 p){
  SkinMotion result=SkinMotion(vec3(0.),vec2(0.),0.,0.);
  bool reactive=skinMotionGain.w>0.||inspectPlacement();
  if(!reactive&&skinPoreOffset.w<=0.)return result;
  vec2 uv=(p.xy-vec2(0.,1.59))/.18+.5;
  vec2 q=vec2(abs(p.x),p.y-1.6)*1000.;
  float footprint=1000.*max(length(dFdx(p)),length(dFdy(p)));
  float face=smoothstep(.055,.087,p.z)*smoothstep(1.49,1.518,p.y)
    *(1.-smoothstep(1.663,1.682,p.y))*(1.-smoothstep(.063,.086,abs(p.x)))*clamp(skinMask(),0.,1.);
  float lateral=2.*smoothstep(-.003,.003,p.x)-1.;
  vec2 foldsAt=q;
  // The variation fields are sampled on the neutral skin, independent
  // of lighting, tone, animation and the camera.
  foldsAt.y+=.92*tissue.variation.x+.26*tissue.variation.y
    +.33*sin(315.*p.x+q.y*.61)+.14*sin(548.*p.x-q.y*.39);
  foldsAt.x+=.38*tissue.variation.x+.22*sin(.44*q.y+q.x*.36);
  float fade=1.-smoothstep(1.35,3.8,footprint);
  if(skinPoreOffset.w>0.)restFolds(tissue,foldsAt,face*skinRelief.y*fade,footprint,lateral);
  if(!reactive)return result;
  vec2 gain=skinMotionGain.xy*face;
  // Full posed charts use the neutral color and normal as their baseline.
  // Keep each independent of the procedural folds, even at partial weight.
  vec3 neutral=tissue.pigment;
  vec2 original=-tissue.relief.slope.xy;
  vec2 ts=original;
  float side=smoothstep(-.004,.004,p.x);
  vec4 top=mix(motionUpperR,motionUpperL,side);
  vec4 lower=mix(motionLowerR,motionLowerL,side);
  float artist=posedAppearance(uv,gain,tissue.pigment,ts,top,lower);
  if(face<=0.)return result;
  result.slope=ts-original;
  result.mask=face*artist;
  if(skinMotionView==7)result.inspect=result.mask;
  if(skinMotionGain.z>0.){
    // An unposed subject can preview a region's extent. This branch
    // writes only the diagnostic scalar, never a material or bake field.
    if(inspectPlacement()){top=vec4(1.);lower=vec4(1.);}
    float depress=inspectPlacement()?1.:mix(motionDepress.y,motionDepress.x,side);
    float raise=top.x,knit=top.y,squint=top.z,smile=top.w;
    float sneer=lower.x,purse=lower.y,opened=lower.z,both=lower.w;
    float brow=max(raise*patchAt(q,vec2(19.,39.),vec2(27.,15.)),
                   knit*patchAt(q,vec2(5.,18.),vec2(10.,13.)));
    float eyes=squint*max(patchAt(q,vec2(49.,5.),vec2(13.,10.)),
                         patchAt(q,vec2(33.,-5.),vec2(14.,6.)));
    float cheek=smile*patchAt(q,vec2(34.,-31.),vec2(18.,23.));
    float nose=sneer*patchAt(q,vec2(14.,-22.),vec2(11.,14.));
    float jaw=opened*patchAt(q,vec2(28.,-66.),vec2(12.,17.));
    float corners=depress*patchAt(q,vec2(23.,-73.),vec2(8.,11.));
    float lips=purse*patchAt(q,vec2(12.,-54.),vec2(12.,13.));
    float combo=both*patchAt(q,vec2(44.,-12.),vec2(14.,5.));
    vec4 regions=vec4(brow,eyes,max(cheek,nose),max(max(lips,jaw),corners));
    if(skinMotionView>=2&&skinMotionView<=5)result.inspect=face*regions[skinMotionView-2];
    if(skinMotionView==6)result.inspect=face*combo;
    if(inspectPlacement())return result;
    result.mask=max(result.mask,face*max(max(max(regions.x,regions.y),max(regions.z,regions.w)),combo));
    vec3 folds=vec3(0.);
    q=foldsAt;
    if(raise>0.)foreheadFolds(folds,q,raise,footprint);
    if(knit>0.){
      motionFold(folds,q,vec2(5.,17.),vec2(.16,.009),vec2(9.,1.05),.34*knit,footprint,true);
      motionFold(folds,q,vec2(10.,17.),vec2(.31,.004),vec2(7.,.68),.13*knit,footprint,true);
    }
    if(squint>0.)orbitalFolds(folds,q,squint,footprint);
    if(smile+sneer>0.){
      motionFold(folds,q,vec2(25.,-46.),vec2(-.51,-.009),vec2(15.,1.34),.37*smile+.15*sneer,footprint,true);
      motionFold(folds,q,vec2(31.,-54.),vec2(-.13,-.012),vec2(9.,.75),.13*smile,footprint,true);
      motionFold(folds,q,vec2(13.,-18.),vec2(.56,.018),vec2(7.,.7),.24*sneer,footprint,false);
    }
    if(depress>0.){
      motionFold(folds,q,vec2(25.,-73.),vec2(-.21,-.025),vec2(8.,.9),.26*depress,footprint,true);
      motionFold(folds,q,vec2(18.,-81.),vec2(.34,.014),vec2(9.,.78),.18*depress,footprint,false);
    }
    if(purse+opened>0.){
      motionFold(folds,q,vec2(9.,-50.),vec2(.19,-.006),vec2(6.,.58),.22*purse,footprint,true);
      motionFold(folds,q,vec2(16.,-52.),vec2(.54,-.012),vec2(5.,.66),.15*purse,footprint,true);
      motionFold(folds,q,vec2(29.,-69.),vec2(-.22,-.02),vec2(8.,.82),.14*opened,footprint,true);
    }
    // The raised malar pad bunches against the lower eyelid only when
    // pull and squeeze occur together on the same side.
    motionFold(folds,q,vec2(43.,-12.),vec2(.27,.018),vec2(12.,.83),.27*both,footprint,false);
    folds*=fade;
    folds.x*=lateral;
    folds.xy*=1.-.29*eyes;
    result.slope+=folds.xy*gain.y;
    float blood=.42*brow+.47*eyes+.86*cheek+.63*nose+.56*combo+.25*lips+.44*corners;
    vec3 change=blood*vec3(.056,-.098,-.084)+jaw*vec3(.018,.046,.034)
      -folds.z*vec3(.63,.79,.82);
    if(gain.x>0.)tissue.pigment=clamp(tissue.pigment*exp(change*gain.x),0.,1.);
    float crease=folds.z*gain.y;
    tissue.rough=clamp(tissue.rough+.19*crease-.024*jaw*gain.y,0.,1.);
    tissue.oil*=1.-clamp(.37*crease,0.,.55);
  }
  result.slope=clamp(result.slope,-1.25,1.25);
  tissue.relief.slope.xy-=result.slope;
  result.colorDelta=tissue.pigment-neutral;
  if(skinMotionView==1)result.inspect=result.mask;
  return result;
}
`
