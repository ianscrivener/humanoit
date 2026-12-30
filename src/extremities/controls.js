import {addFootShapeControls} from './foot-shape-controls.js'
import {responseControls} from './foot-response.js'
import {addNailControls} from './nail-controls.js'
// Left and right DNA joints have mirrored local frames. The same signed
// local rotation therefore creates a visually mirrored gesture.
export const fingers=['thumb','index','middle','ring','pinky']
export const toes=['bigtoe','indextoe','middletoe','ringtoe','littletoe']
export const digitControls=[]
export const toeLabels=['Big toe','Second toe','Third toe','Fourth toe','Little toe']
const labels=['Thumb','Index','Middle','Ring','Little',...toeLabels]
const hands='Hands',feet='Feet'
function control(area,group,kind,id,label,min,max,unit='%',step=1){
  digitControls.push({id,label,area,group,min,max,step,unit,kind})
}
function shape(area,group,id,label,min,max,unit='%',step=1){
  control(area,group,'shape',id,label,min,max,unit,step)
}
function angle(area,group,id,label,min,max){
  control(area,group,'pose',id,label,min,max,'°',1)
}
function action(area,group,id,label,min=0,max=100){
  control(area,group,'pose',id,label,min,max)
}
action(hands,'Gesture','grip','Grip')
action(hands,'Gesture','pinch','Precision pinch')
action(hands,'Gesture','fingerSpread','Spread',-35,100)
action(hands,'Gesture','palmCup','Cup palm')
action(hands,'Gesture','opposition','Thumb opposition')
angle(hands,'Wrist','wristFlex','Flexion',-55,55)
angle(hands,'Wrist','wristDeviation','Radial tilt',-30,20)
angle(hands,'Wrist','wristTurn','Roll',-70,70)
action(hands,'Wrist','wristSupport','Wrist support')
shape(hands,'Wrist','wristWidth','Width',-15,20)
shape(hands,'Wrist','wristDepth','Depth',-15,20)
shape(hands,'Palm','palmWidth','Width',-16,18)
shape(hands,'Palm','palmLength','Length',-14,16)
shape(hands,'Palm','palmDepth','Depth',-22,25)
shape(hands,'Palm','thenar','Thumb pad',-3,5,'mm',.1)
shape(hands,'Palm','hypothenar','Outer pad',-3,5,'mm',.1)
shape(hands,'Palm','hypothenarWidth','Outer palm width',-2,3,'mm',.1)
shape(hands,'Palm','knuckleHeight','Knuckles',-2,3,'mm',.1)
shape(hands,'Palm','fingerSpacing','Finger spacing',-1.5,4,'mm',.1)
for(const [i,id] of fingers.entries()){
  const group=labels[i]
  if(i===0){
    angle(hands,group,'thumbBase','Base flexion',-18,32)
    angle(hands,group,'thumbSpread','Abduction',-15,32)
    angle(hands,group,'thumbRoll','Axial rotation',-35,40)
    angle(hands,group,'thumbMcp','MCP flexion',-20,46)
    angle(hands,group,'thumbIp','IP flexion',-22,65)
    shape(hands,group,'thumbPlacement','Base offset',-7,7,'mm',.1)
    shape(hands,group,'thumbReach','Base reach',-7,7,'mm',.1)
    shape(hands,group,'thumbWebDepth','Web depth',-2,4,'mm',.1)
  }else{
    angle(hands,group,id+'Base','Metacarpal',-5,i>2?15:6)
    angle(hands,group,id+'Mcp','MCP flexion',-35,52)
    angle(hands,group,id+'Pip','PIP flexion',-23,78)
    angle(hands,group,id+'Dip','DIP flexion',-14,60)
    angle(hands,group,id+'Spread','Radial tilt',-12,12)
    angle(hands,group,id+'Roll','Axial rotation',-12,12)
  }
}
action(feet,'Action','toeCurl','Curl toes',-100,100)
action(feet,'Action','toeFan','Splay toes',-58,100)
action(feet,'Sole','toeCompliance','Contact softness')
action(feet,'Sole','toeSideFill','Soft tissue between toes')
action(feet,'Action','toeGather','Draw toes together')
action(feet,'Action','toeLift','Lift toes')
angle(feet,'Ankle','ankleFlex','Dorsiflexion',-48,27)
angle(feet,'Ankle','ankleRoll','Inversion',-20,32)
angle(feet,'Ankle','ankleTurn','Turn out',-24,32)
angle(feet,'Sole','ballFlex','Ball extension',-22,55)
angle(feet,'Sole','ballRoll','Ball roll',-10,10)
angle(feet,'Sole','ballTurn','Ball turn',-9,8)
angle(feet,'Sole','archFlex','Longitudinal arch',-8,12)
angle(feet,'Sole','metatarsalFan','Metatarsal fan',-2,7)
action(feet,'Sole','padCompression','Pad loading')
action(feet,'Sole','plantarFolds','Flexion creases')
addFootShapeControls(shape)
shape(feet,'Lower leg','calfMass','Muscle bulk',0,100)
shape(feet,'Lower leg','calfFat','Fat padding',0,100)
shape(feet,'Lower leg','calfMedialLength','Medial head length',-100,100)
shape(feet,'Lower leg','calfLateralLength','Lateral head length',-100,100)
shape(feet,'Lower leg','soleusHeight','Soleus junction height',-100,100)
shape(feet,'Ankle','ankleWidth','Width',-15,18)
shape(feet,'Ankle','ankleOffset','Ankle side offset',-5,5,'mm',.1)
shape(feet,'Ankle','ankleDepth','Depth',-15,18)
shape(feet,'Ankle','ankleBone','Ankle bones',-2,2.5,'mm',.1)
shape(feet,'Sole','footResidual','Footsie surface fit',0,100)
shape(feet,'Sole','forefootWidth','Ball width',-14,16)
shape(feet,'Sole','forefootTaper','Forefoot taper',-15,14)
shape(feet,'Sole','innerBall','Inner ball fullness',-4,5,'mm',.1)
shape(feet,'Sole','outerBall','Outer ball fullness',-4,5,'mm',.1)
shape(feet,'Sole','instepFullness','Instep fullness',-5,7,'mm',.1)
shape(feet,'Sole','ballDepth','Ball depth',-16,20)
shape(feet,'Sole','heelWidth','Heel width',-18,20)
shape(feet,'Sole','heelDepth','Heel projection',-5,7,'mm',.1)
shape(feet,'Sole','archHeight','Arch height',-5,11,'mm',.1)
shape(feet,'Sole','archWidth','Midfoot width',-14,16)
shape(feet,'Sole','archBend','Midfoot side offset',-5,5,'mm',.1)
shape(feet,'Sole','toeWebDepth','Toe web depth',-4,7,'mm',.1)
shape(feet,'Sole','toePacking','Close-set toes',0,100)
shape(feet,'Sole','toeJointFullness','Toe joint fullness',-1,2.5,'mm',.1)
shape(feet,'Sole','toeSpacing','Toe spacing',0,2.8,'mm',.1)
for(const [i,id] of toes.entries()){
  const group=labels[i+5]
  angle(feet,group,id+'Mtp','MTP extension',-19,54)
  angle(feet,group,id+'Ip',i?'PIP flexion':'IP flexion',-20,id==='littletoe'?37:42)
  if(i)angle(feet,group,id+'Dip','DIP flexion',-12,i===4?26:34)
  angle(feet,group,id+'Spread','Outward tilt',-7,9)
  angle(feet,group,id+'Roll','Axial rotation',-12,12)
}
for(const [i,id] of [...fingers,...toes].entries()){
  const group=labels[i],area=i<5?hands:feet
  shape(area,group,id+'Length','Length',-22,24)
  if(area===hands){
    if(i){
      shape(hands,group,id+'PipPosition','PIP position',-5,5,'mm',.1)
      shape(hands,group,id+'DipPosition','DIP position',-5,5,'mm',.1)
    }else shape(hands,group,'thumbIpPosition','IP position',-5,5,'mm',.1)
  }else{
    shape(feet,group,id+'Heading','Resting angle',i===5?-8:-5,i===5?10:5,'°',.1)
    shape(feet,group,id+'TipHeading','Tip angle',-18,18,'°',.1)
    if(i===5){
      shape(feet,group,'bigtoeProminence','Inner prominence',-1.5,4,'mm',.1)
      shape(feet,group,'bigtoeRestRoll','Resting roll',-10,10,'°',.1)
    }
  }
  shape(area,group,id+'Width','Width',-20,20)
  if(area===hands){
    shape(hands,group,id+'ShaftWidth','Shaft width',-20,16)
    shape(hands,group,id+'JointWidth',i?'PIP width':'IP width',-16,18)
    if(i){
      shape(hands,group,id+'DistalJointWidth','DIP width',-16,18)
      shape(hands,group,id+'JointBias','Joint bias toward little finger',-10,10)
      shape(hands,group,id+'PipDefinition','PIP definition',0,100)
    }
  }else{
    shape(feet,group,id+'ShaftWidth','Shaft width',-18,24)
    shape(feet,group,id+'JointWidth','Joint width',-18,24)
    shape(feet,group,id+'JointHeight','Joint crest height',-1.5,2.5,'mm',.1)
    shape(feet,group,id+'JointShift','Crest toward little toe',-2.5,2.5,'mm',.1)
    shape(feet,group,id+'JointTilt','Inner shoulder lift',-3.5,3.5,'mm',.1)
    shape(feet,group,id+'PulpWidth','Tip fullness',-20,32)
    shape(feet,group,id+'PulpBias','Tip bias toward little toe',-20,20)
  }
  shape(area,group,id+'Depth','Depth',-18,22)
  shape(area,group,id+'Taper','Tip taper',-18,24)
  shape(area,group,id+'Offset','Side offset',i<5?-3:-1.5,i<5?3:1.5,'mm',.1)
  shape(area,group,id+'Pad','Tip pad',-1.5,2,'mm',.1)
  shape(area,group,id+'NailLength','Nail bed length',-20,20)
  shape(area,group,id+'NailWidth','Nail bed width',-20,20)
}
export const digitPresets={
  open:{area:hands,label:'Open',values:{
    indexMcp:-12,indexPip:-10,indexDip:-3,middleMcp:-15,middlePip:-19,middleDip:-4,
    ringMcp:-17,ringPip:-22,ringDip:-5,pinkyMcp:-13,pinkyPip:-18,pinkyDip:-4,fingerSpread:34,thumbBase:-4
  }},
  fist:{area:hands,label:'Fist',values:{grip:100,opposition:90,palmCup:30}},
  pinch:{area:hands,label:'Pinch',values:{pinch:100}},
  point:{area:hands,label:'Point',values:{middleMcp:40,middlePip:50,middleDip:34,ringMcp:39,ringPip:48,ringDip:34,pinkyMcp:38,pinkyPip:48,pinkyDip:36,fingerSpread:36,indexMcp:-10,indexPip:-9,opposition:37,palmCup:38}},
  hold:{area:hands,label:'Hold',values:{grip:58,opposition:52,palmCup:34}},
  fan:{area:hands,label:'Fan',values:{fingerSpread:90,thumbSpread:13}},
  splayed:{area:feet,label:'Splay',values:{toeFan:86}},
  toesUp:{area:feet,label:'Toes up',values:{toeLift:72}},
  curled:{area:feet,label:'Curl',values:{toeCurl:70}},
  tiptoe:{area:feet,label:'Tiptoe',values:{ankleFlex:-29,ballFlex:26,toeLift:12}},
  pointed:{area:feet,label:'Point',values:{ankleFlex:-35,ballFlex:-6,toeCurl:14}},
  ballet:{area:feet,label:'Turn out',values:{ankleTurn:21,ankleFlex:-6,ballFlex:8}}
}
addNailControls({shape,angle,hands,fingers,feet,toes,labels,action,digitControls})
digitControls.push(...responseControls)
const keys=Object.fromEntries(digitControls.map(c=>[c.id,c]))
export function controlsFor(settings,side,kind){
  const values=Object.create(null)
  const local=settings?.[side]
  let active=false
  for(const id in keys){
    const c=keys[id]
    if((c.fingerPlate?'fingerPlates':c.plate?'plates':c.kind)!==kind)continue
    const raw=local?.[id]??settings?.[id]
    const v=Number.isFinite(raw)?Math.min(c.max,Math.max(c.min,raw)):0
    values[id]=v
    active||=v!==0
  }
  return active?values:null
}
