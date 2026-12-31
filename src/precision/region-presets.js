// Starting values for a single panel. Applying one never changes the other
// regions, the base identity, the point layer or the expression.
export const regionalPresets={
  Brows:{
    Fine:{hairInnerWidth:-38,hairMidWidth:-48,hairOuterWidth:-36},
    Full:{hairInnerWidth:46,hairMidWidth:44,hairOuterWidth:26,hairStart:-18},
    Tapered:{hairInnerWidth:32,hairMidWidth:8,hairOuterWidth:-41,hairEnd:30},
    Straight:{browInnerY:14,browPeakY:-34,browOuterY:15,hairTail:-22},
    Arched:{browPeakY:28,hairPeak:26,hairBend:35,hairApex:24,hairTail:18},
    Lifted:{browOuterY:42,browPeakY:20,hairTail:-40}
  },
  Skeleton:{
    'Long jaw':{boneRamus:26,boneBody:25,boneChinHeight:22},
    'Short jaw':{boneRamus:-24,boneBody:-13,boneChinHeight:-21},
    'Broad jaw':{boneSpan:48,boneAngle:18}
  },
  Tissue:{
    Lean:{buccalPad:-32,middlePad:-20,submentalPad:-25,temporalPad:-14},
    Full:{medialPad:24,middlePad:31,buccalPad:34,mentalPad:12},
    Sculpted:{deepCheek:32,buccalPad:-38,masseterBulk:20}
  },
  Eyes:{
    Hooded:{lidHood:64,lidFoldHeight:-14,lidFold:28,lidUpper:-34,globeDepth:-18},
    'Deep set':{globeDepth:-68,lidFoldHeight:84,lidFold:72,lidHood:-31,tearTrough:36},
    'Soft lids':{lidFold:-37,lidPad:56,lidLower:28,orbitalFullness:24,tearTrough:-18},
    'Wide awake':{lidUpper:46,lidFoldHeight:60,lidLower:-24,lidFold:29,globeDepth:15},
    'Relaxed lids':{lidUpper:-42,lidLower:13,lidPad:31,lidHood:22},
    'Defined rim':{lidPad:60,tearTrough:54,orbitalFullness:32,lidFoldHeight:43,lidFold:46}
  },
  Outline:{
    Oval:{foreheadRound:26,templeCurve:15,upperWidth:15,taper:52,jawFlare:-34,jawSlope:34},
    Round:{foreheadRound:45,templeCurve:40,upperWidth:70,taper:-26,jawFlare:20,jawSlope:58,underJaw:42},
    Square:{templeCurve:30,upperWidth:10,taper:-78,jawFlare:85,jawSlope:-62,jawSet:22},
    Heart:{foreheadRound:35,templeCurve:76,upperWidth:46,taper:83,jawFlare:-61,jawSlope:23},
    Diamond:{templeCurve:-58,upperWidth:86,taper:52,jawFlare:-40,jawSlope:5},
    Long:{templeCurve:-30,upperWidth:-72,taper:23,jawFlare:-32,jawSlope:-69,underJaw:-34}
  },
  'Upper jaw':{
    'Soft profile':{columellaTilt:40,philtrumSlope:32,upperEversion:38},
    Recessed:{maxillaDepth:-42,paranasal:-22,canineHollow:20},
    Forward:{maxillaDepth:43,alveolarCurve:20,paranasal:24},
    Broad:{maxillaSpan:56,dentalWidth:32,malarShelf:32,upperLipSpan:18},
    Compact:{midfaceLength:-47,maxillaSpan:-22,paranasal:15}
  },
  'Lower jaw':{
    Defined:{jawBorder:72,neckJunction:54,chinFold:18},
    Tapered:{ramusHeight:-12,angleSpan:-48,mandibleBow:-23,preJaw:-18,chinBaseArc:16},
    Angular:{ramusHeight:22,angleSpan:42,gonialAngle:50,masseter:18,submentalCurve:16},
    Rounded:{gonialAngle:-40,mandibleBow:32,preJaw:27,chinBaseArc:-14},
    Projected:{mandibleDepth:47,jawPitch:-18,throatSet:16},
    Retruded:{mandibleDepth:-42,jawPitch:22,submentalCurve:-14}
  },
  Cheeks:{
    Full:{cheekPeak:24,apple:82,hollow:-45,lowerPad:55},
    Sculpted:{cheekPeak:62,cheekLift:67,apple:20,hollow:69,lowerPad:-22},
    Dimples:{apple:40,smileLine:33,dimple:72}
  },
  Chin:{
    Rounded:{chinPad:42,chinSquare:20,chinRise:20,chinPoint:-28},
    Tapered:{chinPad:12,chinPoint:55,chinSquare:-61,chinTilt:34},
    Cleft:{chinSquare:33,chinPad:40,chinCleft:76,chinGroove:27}
  },
  Nose:{
    Fine:{hairInnerWidth:-38,hairMidWidth:-48,hairOuterWidth:-36},
    Full:{hairInnerWidth:46,hairMidWidth:44,hairOuterWidth:26,hairStart:-18},
    Tapered:{hairInnerWidth:32,hairMidWidth:8,hairOuterWidth:-41,hairEnd:30},
    Straight:{dorsum:26,supratip:-20,tipRound:-30,tipLift:-24,tipSpan:-16},
    Upturned:{dorsum:-35,supratip:28,tipLift:67,rimLift:33,septum:-30},
    Convex:{dorsum:67,supratip:-25,tipLift:-25,septum:31},
    Narrow:{bridgeSpan:-43,tipSpan:-48,wingFlare:-62,nostrilSpan:-26},
    Broad:{bridgeSpan:46,tipSpan:53,wingFlare:68,nostrilSpan:26},
    Soft:{tipSpan:16,tipRound:-23,rimCover:52,tipBase:20,dorsum:-25}
  },
  Lips:{
    Bow:{bow:65,bowWidth:10,upperArc:-12,upperRoll:23,lipPeak:36,lowerRoll:20,philtrum:16},
    Full:{upperRoll:50,upperEdge:60,upperArc:35,lowerRoll:56,lowerEdge:49,lowerPadLip:34},
    Narrow:{cornerSpan:-63,upperEdge:-18,lowerEdge:-15,cornerInset:28},
    Soft:{bow:-43,upperArc:25,lowerPadLip:19,lipPeak:-24,sealArc:12},
    Wide:{cornerSpan:72,cornerRise:9,cornerInset:12,upperArc:18,lowerPadLip:25},
    Lifted:{cornerRise:53,cornerInset:24,sealArc:-33,upperRoll:17,lowerEdge:13}
  },
  'Head shape':{
    'Tall crown':{crownHeight:45,crownWidth:20},
    'Low crown':{crownHeight:-40},
    'Short lower face':{lowerFaceLength:-40},
    'Long lower face':{lowerFaceLength:40},
    'Ears out':{earFlare:50},
    'Ears close':{earFlare:-50}
  }
}
