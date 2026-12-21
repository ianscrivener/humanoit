import {bindGroom} from '../portrait/fiber-recipe.js'
import {lashSettings} from '../portrait/head-properties.js'
import {beardPresets} from '../portrait/fidelity-settings.js'

// A fresh procedural portrait. No fitted maps or package-dependent identity.
export function faceFidelityStudy(state,body){
  state.name='Face fidelity · Stubble'
  Object.assign(state.head.values,{
    faceWidth:19,forehead:-9,temples:16,skullDepth:8,
    jawWidth:51,jawHeight:-40,chinWidth:48,chinLength:23,chinDepth:33,
    cheekbone:34,cheekHeight:17,cheekVolume:-38,
    browDepth:63,browHeight:-38,browArch:-24,
    eyeDepth:-24,eyeSize:-11,eyeOpen:-26,eyeWidth:11,eyeSpace:3,
    bridge:27,noseWidth:18,noseLength:15,noseDepth:21,tipAngle:-7,
    mouthWidth:23,upperLip:-39,lowerLip:-29,earSize:7
  })
  const side={
    angleSpan:29,gonialAngle:41,chinSquare:47,chinPoint:-20,jawBorder:25,chinCleft:14,
    hollow:40,buccalExtension:-24,lowerPad:-16,smileLine:24,
    rimDepth:31,glabellaDepth:22,lidHood:39,lidUpper:-32,lidFoldHeight:-15,
    lidFold:13,lidPad:23,tearTrough:27,orbitalFullness:15,cornerFold:12,
    hairSpread:22,hairInnerWidth:44,hairMidWidth:23,hairOuterWidth:15,hairPeak:-16,
    hairTuft:16,hairStart:-19,hairHead:-13,hairBodyY:-19
  }
  state.head.anatomy={left:{...side,hairBrush:19},right:{...side,hairBrush:14,hairPeak:-11,lidUpper:-26}}
  state.head.lashes='ShortFine'
  Object.assign(state.look,{
    faceFidelity:true,shade:'studio',renderStyle:'realistic',hair:'none',
    clothing:true,outer:'warmup',bottom:'trousers',top:'#293340',shorts:'#232936',trim:'#525c68',
    skin:'#af7c5c',skinOlive:8,skinSaturation:93,skinBroadPattern:0,skinBroadStrength:56,skinFinePattern:0,skinFineStrength:83,
    skinLocalCheekLFlush:6,skinLocalCheekRFlush:4,skinLocalEyeLTone:7,skinLocalEyeRTone:6,
    skinPorePattern:2,skinPoreStretch:42,skinPoreAngle:50,skinPoreScale:121,skinTexture:89,
    skinPoreZone:24,skinRoughness:58,skinFreckles:8,skinLines:63,skinNormal:87,skinGrain:24,
    skinEye:39,skinOilBreak:36,skinCavity:63,skinScatter:65,
    lipColor:'#896858',lipTint:37,lipGloss:5,lipWetness:14,lipFine:54,lipFeather:32,
    eyeColor:'#644632',eyeInnerColor:'#8b5c34',eyeInnerMix:26,eyeRing:61,
    creatorLashes:lashSettings({Melanin:.68,Redness:.12,UpperLength:.32,LowerLength:.28,
      FibreWidth:.38,Curl:.25,Fan:.38,Clumping:.15,SaltAndPepper:.01}),
    ...beardPresets.Stubble,beardColor:'#342422',beardGray:4,beardVariation:44,beardDiameterMm:.103,
    browColor:'#3a2821',browDensity:91,browLengthMm:6.6,browDiameterMm:.087,browVariation:38,browLift:26,browTaper:88,
    fuzzDensity:24,fuzzLengthMm:.8,fuzzColor:'#b99471',
    light:'nocturne',lightAngle:-7,keyElevation:29,keyPower:110,fillPower:78,edgePower:68
  })
  if(body)bindGroom(state.look,body)
  return state
}
