import {starter} from '../content/starter.js'
import {browMuscles} from './brow-muscles.js'
// A presentation rig can be applied from the Face library but is not an
// independent Creator shape for precision editing or blending.
export const faceCards=Object.fromEntries(starter.faces.map(({id,...card})=>[id,card]))
export const presets=Object.fromEntries(Object.entries(faceCards).filter(([,card])=>!card.base))

// Retired identities still supply the original shape for saves and blend layers.
export const allPresets={
  ...presets,
  iris:{label:'Iris',values:{temples:-8,browHeight:19,browArch:12,eyeSize:24,eyeSpace:8,eyeTilt:18,bridge:-17,noseWidth:-24,noseLength:-15,tipAngle:12,cheekbone:31,cheekVolume:6,mouthWidth:-4,upperLip:26,lowerLip:21,jawWidth:-31,chinLength:-11,chinWidth:-14}},
  lena:{label:'Lena',values:{faceWidth:17,forehead:9,eyeSpace:-12,eyeTilt:-16,eyeOpen:14,noseWidth:11,noseLength:-26,cheekVolume:38,cheekbone:13,mouthWidth:20,upperLip:13,lowerLip:17,mouthHeight:5,chinLength:-26,jawWidth:-8}},
  mira:{label:'Mira',values:{temples:9,browHeight:18,browArch:18,eyeSize:12,eyeSpace:21,eyeTilt:31,noseWidth:36,bridge:-32,noseLength:-8,noseDepth:-20,tipAngle:11,cheekbone:28,cheekVolume:11,mouthWidth:28,upperLip:37,lowerLip:31,chinDepth:19,jawWidth:-7}},
  noa:{label:'Noa',values:{faceWidth:-21,forehead:8,temples:-13,browHeight:-5,eyeSize:7,eyeTilt:9,eyeDepth:-18,noseWidth:-18,bridge:18,noseLength:16,noseDepth:14,cheekbone:14,cheekVolume:-17,lowerLip:9,mouthWidth:-11,jawWidth:-8,chinDepth:9,chinLength:19}},
  orion:{label:'Orion',values:{faceWidth:22,temples:19,browHeight:-22,browDepth:35,browArch:-11,eyeSize:-6,eyeSpace:-7,eyeDepth:-16,bridge:23,noseWidth:17,noseDepth:22,noseLength:16,cheekbone:7,cheekVolume:-21,jawWidth:36,jawHeight:-26,chinLength:15,chinWidth:27,chinDepth:25,mouthWidth:11}},
  kai:{label:'Kai',values:{faceWidth:11,browHeight:-18,browArch:-21,eyeSize:5,eyeTilt:19,eyeOpen:-14,eyeSpace:17,noseWidth:9,bridge:-22,cheekbone:24,cheekVolume:-7,mouthWidth:10,lowerLip:13,chinWidth:18,jawWidth:22,chinLength:10}},
  ari:{label:'Ari',values:{faceWidth:-4,temples:-9,browHeight:-13,browDepth:19,eyeSpace:3,eyeOpen:-14,bridge:21,noseLength:32,noseDepth:26,tipAngle:-14,cheekbone:24,cheekVolume:-13,mouthWidth:13,chinWidth:12,chinLength:7,chinDepth:24,earSize:13}},
}

export function selectedPreset(head){
  const recipe=allPresets[head.recipe]?.settings
  return recipe&&recipe.preset===head.preset?head.recipe:head.preset
}

function presetShape(id){
  id=faceCards[id]?.base??id
  const settings=allPresets[id]?.settings
  return settings?{...structuredClone(settings),recipe:id}:{preset:id}
}

export function faceSettings(preset='neutral',previous={}){
  const {expression={},rawExpression={},lashes='default',teeth={},scale=1}=previous
  return {values:{},symmetry:true,edits:{},strokes:{},pairedLayout:true,pins:[],transforms:{},blend:{},blendMode:'both',
    hfVariant:0,hfStrength:1,hfRegions:{},expression,rawExpression,...(previous.tissue===true?{tissue:true}:{}),lashes,teeth,...(previous.smileStyle?{smileStyle:previous.smileStyle}:{}),globalDelta:1,detailScale:1,scale,added:[],removed:[],...presetShape(preset)}
}

// Each operation is either a regional transform (patch name) or a sculpt
// marker delta (vertex). Positive X points to the model's anatomical left.
// Bilateral semantic sliders always adjust both halves.
export const semantics=[
  ['Proportions','faceWidth','Face width',['skullSide_L',5,0,0],['cheekbone_L',4.5,0,0],['cheek_L',4,0,0],['jaw_L',3.5,0,0],['ear_L',4.2,0,0]],
  ['Proportions','forehead','Forehead height',['forheadTop',0,5,0],['skullTop',0,7,0]],
  ['Proportions','temples','Temple width',['skullSide_L',5,0,0],['forhead_L',3,0,0]],
  ['Proportions','skullDepth','Cranial depth',['skullBack',0,0,-8],['skullTop',0,0,-3]],
  ['Brows','browHeight','Brow height',['forhead_L',0,4.2,0],[5117,0,1.8,0],[5120,0,2.6,0],[5118,0,2.2,0]],
  ['Brows','browArch','Arch',[5117,0,-2,0],[5120,0,5,0],[5118,0,-2,0]],
  ['Brows','browDepth','Brow projection',['forhead_L',0,0,4.8],[16044,0,0,2]],
  ['Eyes','eyeSize','Eye size',['eye_L',0,0,0,.135]],
  ['Eyes','eyeSpace','Eye spacing',['eye_L',4.75,0,0]],
  ['Eyes','eyeHeight','Eye height',['eye_L',0,3.8,0],['forhead_L',0,1.5,0]],
  ['Eyes','eyeDepth','Eye depth',['eye_L',0,0,4.25]],
  ['Eyes','eyeTilt','Outer tilt',['eye_L',0,0,0,0,0,0,8]],
  ['Eyes','eyeOpen','Opening',[4050,0,3.9,0],[7636,0,-2.9,0]],
  ['Eyes','eyeWidth','Corner span',[3891,4,0,-1],[4019,-2,0,.2]],
  ['Nose','bridge','Bridge',[2935,0,0,6.7],[9819,0,0,2.8]],
  ['Nose','noseWidth','Nostril width',[11424,6,0,0],[22588,2,0,0]],
  ['Nose','noseLength','Length',['nose',0,-3,0],[17088,0,-4.1,0],[17148,0,-2,0]],
  ['Nose','noseDepth','Projection',['nose',0,0,3.2],[17088,0,0,5]],
  ['Nose','tipAngle','Tip angle',[17088,0,5,0],[17148,0,2,0],['nose',0,0,0,0,-6]],
  ['Cheeks','cheekbone','Cheekbone prominence',['cheekbone_L',2,1.25,5],[5111,1,0,2]],
  ['Cheeks','cheekHeight','Cheekbone height',['cheekbone_L',0,4.1,0]],
  ['Cheeks','cheekVolume','Cheek fullness',['cheek_L',3.8,0,5],[5369,2,0,3],[3667,1,0,2]],
  ['Mouth','mouthWidth','Width',[6135,7.4,0,-1.1],[6099,2.4,0,0],[3121,2.4,0,0]],
  ['Mouth','mouthHeight','Mouth assembly height',['mouth',0,4.2,0]],
  ['Mouth','mouthDepth','Projection',['mouth',0,0,4.4]],
  ['Mouth','upperLip','Upper lip fullness',[2909,2,3.6,2.4],[6099,0,2.5,2.1]],
  ['Mouth','lowerLip','Lower lip fullness',[2879,0,-3.6,2.5],[3121,0,-2.1,1.9]],
  ['Mouth','cornerLift','Corner height',[6135,0,4.6,0],[6405,0,1.4,0]],
  ['Jaw and chin','jawWidth','Jaw width',['jaw_L',5.7,0,0],[5339,5,0,0]],
  ['Jaw and chin','jawHeight','Jaw angle',['jaw_L',0,6,0],[5339,0,3,0]],
  ['Jaw and chin','chinLength','Chin length',['chin',0,-4.7,0],['jaw',0,-3,0],[16958,0,-2.1,0]],
  ['Jaw and chin','chinDepth','Chin projection',['chin',0,0,5.5],[16958,0,0,2.8]],
  ['Jaw and chin','chinWidth','Chin width',[5542,6.2,0,0],[10985,3,0,0]],
  ['Ears','earSize','Ear size',['ear_L',0,0,0,.14]],
  ['Ears','earHeight','Ear height',['ear_L',0,5.6,0]],
  ['Ears','earDepth','Ear position · back / forward',['ear_L',0,0,8]],
  ['Ears','earAngle','Ear angle',['ear_L',1,0,0,0,0,-9],[8020,3,0,0],[8143,3,0,0]]
]
const def=(id,label,group,min=-100,max=100,step=1,value=0)=>({id,label,group,min,max,step,default:value})
export const controls=semantics.map(([group,id,label])=>def(id,label,group))
export const faces=[
  ['browRaise','Raise brows','Brows','browRaiseIn','browRaiseOuter'],
  ['browInner','Inner brow','Brows','browRaiseIn'],
  ['browOuter','Outer brow raise','Brows','browRaiseOuter'],
  ['browSpread','Brow spread','Brows','browLateral'],
  ['browDown','Knit brows','Brows','browDown'],
  ...browMuscles,
  ['blink','Blink','Eyes','eyeBlink'],
  ['blinkL','Blink left','Eyes','eyeBlinkL'],
  ['blinkR','Blink right','Eyes','eyeBlinkR'],
  ['widen','Widen eyes','Eyes','eyeWiden'],
  ['squint','Squint','Eyes','eyeSquintInner',['eyeCheekRaise',.48]],
  ['lidRelax','Relax upper lids','Eyes','eyeRelax'],
  ['lidRaise','Lift lower lids','Eyes','eyeLowerLidUp'],
  ['cheekRaise','Raise cheeks','Eyes','eyeCheekRaise'],
  ['lookX','Look left / right','Eyes','eyeLookLeft','eyeLookRight'],
  ['lookY','Look down / up','Eyes','eyeLookDown','eyeLookUp'],
  ['wrinkle','Wrinkle nose','Nose','noseWrinkle'],
  ['nostril','Flare nostrils','Nose','noseNostrilDilate'],
  ['smile','Smile','Mouth','mouthCornerPull',['eyeCheekRaise',.24],['mouthDimple',.12]],
  ['frown','Frown','Mouth','mouthCornerDepress'],
  ['purse','Purse lips','Mouth','mouthLipsPurseU','mouthLipsPurseD'],
  ['funnel','Round lips','Mouth','mouthFunnelU','mouthFunnelD'],
  ['lipContact','Hold lip corners','Mouth',['mouthLipsStickyLPh1',.63],['mouthLipsStickyRPh1',.63],['mouthLipsStickyLPh2',.74],['mouthLipsStickyRPh2',.74]],
  ['stretch','Stretch lips','Mouth','mouthStretch'],
  ['upperLip','Raise upper lip','Mouth','mouthUpperLipRaise'],
  ['lowerLip','Lower bottom lip','Mouth','mouthLowerLipDepress'],
  ['puff','Puff cheeks','Mouth','mouthCheekBlow'],
  ['jawOpen','Open jaw','Jaw','jawOpen'],
  ['jawShift','Shift jaw','Jaw','jawRight','jawLeft'],
  ['jawFwd','Jaw forward','Jaw','jawFwd']
]
const signed=new Set(['lookX','lookY','jawShift'])
export const expressions=faces.map(([id,label,group])=>def(id,label,group,signed.has(id)?-1:0,1,.01))
export const allExpressionPresets={
  neutral:{label:'Neutral',values:{}},
  smile:{label:'Smile',values:{smile:.76,upperLip:.19,jawOpen:.11}},
  laugh:{label:'Laugh',values:{smile:.91,squint:.53,jawOpen:.58,upperLip:.41,lowerLip:.28}},
  surprise:{label:'Surprise',values:{browRaise:.79,widen:.58,jawOpen:.41,funnel:.36}},
  browFurrow:{label:'Furrow',values:{corrugatorL:.85,corrugatorR:.85,depressorBrowL:.55,depressorBrowR:.55,procerus:.48}},
  browQuery:{label:'Question',values:{frontalLateralL:.82,frontalMedialL:.3,corrugatorR:.44,depressorBrowR:.32}},
  concern:{label:'Concern',values:{browInner:.65,browDown:.26,frown:.47}},
  blink:{label:'Blink',values:{blink:1}},
  teeth:{label:'Show teeth',values:{smile:.48,upperLip:.52,lowerLip:.57,jawOpen:.21}},
}
export const expressionPresets=allExpressionPresets
export const toothModes=[
  ['length','Tooth length',0,1],['spacing','Spacing',2,3],['upperShift','Upper shift',4,5],
  ['lowerShift','Lower shift',6,7],['overbite','Overbite',8,9],['overjet','Overjet',-1,10],
  ['wear','Worn down',-1,11],['canine','Polycanine',-1,12],['recession','Receding gums',-1,13],
  ['narrow','Narrowness',-1,14]
]
export const teethControls=toothModes.map(([id,label,a])=>def(id,label,'Teeth',a<0&&id!=='overjet'?0:-1,1,.001))
teethControls.push(def('variation','Variation','Teeth',0,1,.001))
export const lashes=['default','LongCurl','LongSlightCurl','LongThickCurl','ShortFine','ShortSparse','ShortThin'].map(id=>({
  id,label:id==='default'?'Natural':id.replace(/([a-z])([A-Z])/g,'$1 $2')
}))
