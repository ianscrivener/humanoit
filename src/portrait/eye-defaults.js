// Numerical domains of the material-space controls in humanoit.eyes/1.
// Slider normalization, validation and legacy project reads share these limits.
export const eyeLimits={
  Iris:{
    Relief:[0,2],IrisRotation:[0,1],PrimaryColorU:[0,1],PrimaryColorV:[0,1],
    SecondaryColorU:[0,1],SecondaryColorV:[0,1],
    ColorBlend:[0,1],ColorBlendSoftness:[0,1],ShadowDetails:[0,1],
    LimbalRingSize:[.6,.85],LimbalRingSoftness:[.02,.15],GlobalSaturation:[0,4]
  },
  Pupil:{Dilation:[.85,1.2],Feather:[0,1]},
  Cornea:{Size:[.145,.185],LimbusSoftness:[.03,.15]},
  Sclera:{Rotation:[0,1],TransmissionSpread:[.03,.2],VascularityIntensity:[0,2],VascularityCoverage:[.1,.4]}
}

// Sample the local color plane on either side of a fibre. The offsets are
// in normalized picker units, the shadow multiplier is in linear RGB.
export const materialConstants={
  'Iris Color Hue Variation':.065,
  'Iris Color Value Variation':.18,
  'Iris Shadow Details Color':[.09,.075,.06],
  'Pupil Feather Softness':.055
}

// Inner and outer pigments use the same coordinates as the two color handles.
function study(pattern,core,rim,blend,saturation,detail,width=.29,vascularity=.2){
  return {
    Iris:{
      Relief:1,IrisRotation:0,
      PrimaryColorU:core[0],PrimaryColorV:core[1],SecondaryColorU:rim[0],SecondaryColorV:rim[1],
      ColorBlend:blend,ColorBlendSoftness:width,ShadowDetails:detail,
      LimbalRingSize:.716,LimbalRingSoftness:.12,GlobalSaturation:saturation,
      LimbalRingColor:[.43,.42,.39,1],GlobalTint:[1,1,1,1],IrisPattern:'Iris00'+pattern,BlendMethod:'Radial'
    },
    Pupil:{Dilation:.95,Feather:.35},
    Cornea:{Size:.165,LimbusSoftness:.07,LimbusColor:[.27,.27,.28,1]},
    Sclera:{
      Rotation:0,TransmissionSpread:.11,VascularityIntensity:vascularity,VascularityCoverage:.2,
      Tint:[1,1,1,1],TransmissionColor:[.85,.86,.88,1],bUseCustomTint:false
    }
  }
}

function pair(eye){
  return {EyeLeft:structuredClone(eye),EyeRight:structuredClone(eye)}
}
// The base layer already contains fine vessels. Start without extra redness.
export const eyeReset=study(2,[.77,.37],[.79,.57],.42,1.42,.84,.29,0)
export const defaultEyes=pair(eyeReset)

// Follow the card studies in scripts/eyes/preset-cards.mjs. Each row is a
// fresh pair so one-sided editing cannot affect a sibling or the default.
export const eyePresets=[
  study(2,[.86,.14],[.87,.28],.45,1.04,.81),
  study(6,[.8,.32],[.82,.55],.51,1.21,.99),
  study(3,[.79,.42],[.83,.53],.44,1.47,.8),
  study(1,[.28,.48],[.25,.66],.51,.63,.53),
  study(6,[.33,.78],[.25,.72],.43,.58,.96),
  study(2,[.32,.62],[.31,.76],.54,.48,.82),
  study(8,[.47,.3],[.45,.52],.52,.82,.61),
  study(5,[.56,.39],[.29,.69],.46,1.09,.61,.56),
  study(6,[.52,.41],[.43,.69],.62,.89,.95),
  study(3,[.73,.36],[.3,.76],.53,.9,.73,.52),
  study(5,[.68,.53],[.38,.77],.51,1.13,.65,.47),
  study(2,[.29,.55],[.18,.77],.53,.22,.89)
].map((eye,i)=>({label:'Preset '+String(i+1).padStart(3,'0'),...pair(eye)}))
