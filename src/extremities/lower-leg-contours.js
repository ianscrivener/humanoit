import {clamp,smooth} from '../math/mesh.js'

// Superficial sections in ankle-to-knee percent, then local centre and
// half-widths as fractions of the fitted section. The skin and inspector
// share these paths; the renderer does not need to construct organ meshes.
// Shared schematic cortex landmarks. The active volume is constrained
// by the same two bone paths used by the procedural inspector.
export const shinBones=[
  ['bone','Tibia','',[
    [0,-.24,.18,.4,.35],[6,-.23,.18,.4,.4],[25,-.24,.31,.29,.32],
    [57,-.21,.43,.25,.31],[81,-.19,.42,.33,.35],[94,-.045,.175,.503,.42],[97,-.03,.15,.54,.41],[98,-.027,.14,.48,.36]]],
  ['bone','Fibula','fibula',[
    [0,.63,-.01,.19,.23],[8,.58,0,.155,.18],[34,.51,.06,.095,.114],
    [74,.46,.04,.097,.125],[90,.56,.05,.146,.17],[93,.58,.06,.115,.12],[94,.58,.06,.066,.064]]]
]
export const insertionSteps=9
export const calfPeaks={medial:.654,lateral:.711,soleus:.47,anterior:.57,lateralShin:.56}
export const paths={
  soleus:[
    [17,-.02,-.61,.035,.014],[23,-.035,-.54,.28,.091],[32,-.043,-.483,.51,.192],
    [44,-.035,-.423,.63,.20],[56,-.025,-.38,.678,.17],[70,-.039,-.281,.694,.124],
    [79,-.017,-.224,.614,.103],[84,.072,-.194,.472,.079],[88,.293,-.181,.173,.043],
    [89,.356,-.18,.063,.017]],
  medial:[
    [41,-.31,-.68,.023,.016],[44,-.321,-.68,.158,.062],[50,-.316,-.646,.312,.142],
    [58,-.304,-.607,.389,.225],[66,-.318,-.585,.41,.268],[76,-.327,-.543,.389,.275],
    [84,-.346,-.508,.347,.238],[91,-.388,-.445,.246,.173],[96,-.37,-.399,.146,.082],
    [98,-.355,-.368,.079,.042]],
  lateral:[
    [48,.366,-.664,.027,.015],[50,.356,-.654,.128,.047],[56,.357,-.61,.253,.133],
    [66,.389,-.57,.286,.218],[74,.374,-.562,.318,.266],[82,.36,-.529,.332,.259],
    [90,.374,-.46,.263,.196],[96,.395,-.404,.128,.087],[98,.392,-.379,.071,.044]],
  anterior:[
    [16,.02,.774,.035,.05],[35,.195,.601,.15,.211],[63,.231,.543,.217,.312],
    [78,.246,.524,.208,.277],[91,.402,.402,.11,.131]],
  outer:[
    [24,.747,-.092,.04,.043],[52,.762,.019,.131,.23],[73,.702,.079,.18,.256],
    [86,.74,.137,.121,.194],[93,.68,.241,.04,.06]],
  achilles:[
    [-insertionSteps,.02,-.69,.183,.097],[5,.005,-.794,.147,.117],[16,0,-.819,.142,.096],
    [23,-.022,-.77,.20,.072],[32,-.033,-.748,.324,.047],[43,-.022,-.695,.506,.029],
    [52,.019,-.574,.557,.023],[64,.024,-.464,.422,.018],[74,.042,-.363,.247,.014],
    [80,.019,-.318,.044,.009]]
}

const mix=(a,b,w)=>a+(b-a)*w
const bell=x=>Math.exp(-x*x)

// Shift each distal end in shin coordinates, keeping its own origin;
// soleus sets the start of the free Achilles, not its insertion on the heel.
// Taper to zero before each origin. Even at either limit the mapping is
// strictly increasing, so material sections cannot trade places.
export function station(id,t,offsets){
  if(!offsets)return t
  if(id==='medial'||id==='lateral')return t+offsets[id]*smooth(.95,.42,t)
  if(id==='soleus')return t+offsets.soleus*smooth(.78,.19,t)
  return t
}

export function calfLayout(offsets){
  if(!offsets)return {paths,peaks:calfPeaks}
  const fitted={...paths},peaks={...calfPeaks}
  for(const id of ['medial','lateral','soleus']){
    fitted[id]=paths[id].map(([h,...v])=>[100*station(id,h/100,offsets),...v])
    peaks[id]=station(id,peaks[id],offsets)
  }
  return {paths:fitted,peaks,offsets}
}

// Extra radii in shin lengths, measured in an elliptical shin section.
// The longer medial belly rounds out below the lateral one. Soleus is
// visible around their edges, not as a third bump down the midline.
export function calfShape(t,a,b,layout){
  const back=smooth(.32,-.69,b)
  const end=smooth(.085,.32,t)*smooth(.94,.81,t)
  const flank=bell((b+.38)/.62)*smooth(.28,.91,Math.abs(a))
  function muscle(fit){
    // Keep the proximal and distal tapers tied to the corresponding
    // material landmarks. Lengthening distributes fullness over more skin.
    function lobe(id,low,high){
      const peak=fit?fit.peaks[id]:calfPeaks[id]
      const path=paths[id],base=calfPeaks[id]
      const edge=t<peak?0:path.length-1
      const scale=fit?(peak-fit.paths[id][edge][0]*.01)/(base-path[edge][0]*.01):1
      return bell((t-peak)/((t<peak?low:high)*scale))
    }
    const heads=.046*lobe('medial',.205,.175)*bell((a+.46)/.55)
      +.038*lobe('lateral',.178,.175)*bell((a-.49)/.55)
    return end*(back*heads+.026*flank*lobe('soleus',.216,.216))
  }
  const shaped=muscle(layout)
  // A length edit redistributes the existing belly even at zero added bulk.
  const shift=layout?.offsets?shaped-muscle():0
  const bulk=shaped+end*.006*bell((t-.64)/.24)*smooth(.85,-.25,b)
  // A continuous cover, with less on the tibial crest and a longer
  // distal taper than the active muscle. Leave both joint cuffs alone.
  return [bulk,calfCover(t,b),shift]
}

export function calfCover(t,b){
  return smooth(.085,.32,t)*smooth(.94,.74,t)*(.013+.014*bell((t-.55)/.31))*(1-.42*smooth(.32,.96,b))
}

export function profile(rows,t){
  let j=1
  while(rows[j][0]<t)j++
  const a=rows[j-1],b=rows[j],prev=rows[j-2]??a,next=rows[j+1]??b
  const dt=b[0]-a[0],u=(t-a[0])/dt
  return a.slice(1).map((v,k)=>{
    const i=k+1
    const left=(b[i]-prev[i])/(b[0]-prev[0]),right=(next[i]-v)/(next[0]-a[0])
    return mix(v,b[i],u*u*(3-2*u))+dt*u*(1-u)*((1-u)*left-u*right)
  })
}

// Project each compartment onto the skin in the fitted, elliptical section.
// Width changes with the underlying part. Only the flanks of soleus show
// through; its middle is covered by the two heads and their aponeurosis.
export function surfaceModes(t,a,b,{paths:rows,peaks}){
  const slice=path=>profile(path,clamp(100*t,path[0][0],path.at(-1)[0]))
  const medial=slice(rows.medial),lateral=slice(rows.lateral),soleus=slice(rows.soleus)
  const cord=slice(paths.achilles),anterior=slice(paths.anterior),outer=slice(paths.outer)
  const back=smooth(.12,-.53,b)
  function head([x,z,w,d],peak){
    const u=x/Math.hypot(x,z)
    const i=(a-u)/(.205+.66*w),j=(t-peak)/.173
    const h=back*bell(i)*bell(j)*d/.32
    // The crest and shoulders integrate to zero on a flat chart.
    // The area projection handles the actual curved surface.
    return [h,h*(1-1.5*i*i-.5*j*j)]
  }
  const [inner,innerRim]=head(medial,peaks.medial)
  const [outerHead,outerRim]=head(lateral,peaks.lateral)
  const seam=(medial[0]+medial[2]+lateral[0]-lateral[2])*.5
  const cleft=back*bell((a-seam)/.21)*bell((t-peaks.lateral-.027)/.15)
  const waist=back*bell((t-.01*rows.medial[0][0]-.001)/.139)
  const flank=bell((b+.54)/.38)*smooth(.39,.86,Math.abs(a))
  const sole=flank*bell((t-peaks.soleus)/.157)*soleus[2]/.72
  const crest=anterior[0]/Math.hypot(anterior[0],anterior[1])
  const front=smooth(.09,.69,b)*bell((t-calfPeaks.anterior)/.25)
  const across=(a-crest)/(.184+.74*anterior[2])
  const tibial=front*bell(across)
  const ridge=outer[1]/Math.hypot(outer[0],outer[1])
  const fibular=smooth(.38,.88,a)*bell((b-ridge)/(.24+.8*outer[3]))*bell((t-.557)/.211)
  // The narrow cord fans out at the aponeurosis. Two shallow gutters
  // join it to the flanking soleus, fading where foot relief takes over.
  const x=(a-cord[0])/(cord[2]+.078)
  const tendon=back*bell((t-.211)/.16)*(bell(x)-.61*bell((Math.abs(x)-1.73)/.96))
  const calfRelief=.076*inner+.069*outerHead-.047*cleft+.042*sole-.022*waist
  const shinRelief=.039*tibial+.029*fibular-.023*front*bell((a-crest+.35)/.174)
    -.019*smooth(.4,.9,a)*bell((b-.53)/.204)*bell((t-.563)/.216)
  // Broad changes of plane need real displacement, even in profile. The
  // lower borders sweep up the sides of the leg, not around it like a
  // horizontal band. Fit them once to the two independent insertions.
  const side=smooth(-.22,.22,a)
  const end=mix(rows.medial[0][0],rows.lateral[0][0],side)*.01
  const border=t-end-.23*a*a
  const rim=back*bell((Math.abs(a)-.59)/.4)*
    (bell((border-.088)/.096)-.78*bell((border+.018)/.071))
  // The soleus narrows towards the tendon. Separate it from the long
  // lateral compartment, including the turn behind the outer ankle.
  const fan=(t-rows.soleus[0][0]*.01)
  const apron=back*bell((fan-.18)/.159)*bell((Math.abs(a)-.36-1.28*fan)/.257)
  const groove=smooth(.47,.88,a)*bell((b+.40-.33*(t-.42))/.205)*bell((t-.463)/.27)
  // The proximal belly curls up to the fibular neck. The shorter
  // distal belly runs behind it into the retromalleolar channel.
  // Resolve the moving shoulders here, not a second solid volume.
  const outside=smooth(.43,.86,a)
  const track=b-ridge
  const longus=outside*bell((t-.666)/.184)*
    (bell((track-.035)/.292)-.62*bell((track+.37)/.213)-.47*bell((track-.45)/.23))
  const brevis=outside*bell((t-.409)/.159)*
    (bell((track+.084)/.265)-.59*bell((track+.457)/.194)-.47*bell((track-.295)/.21))
  // First-order roll of the shared border. Moving the crest between
  // the two bellies exchanges the shoulders instead of inflating both.
  const acrossSide=track/.254
  const rock=outside*bell((t-.542)/.189)*acrossSide*bell(acrossSide)
  const turn=b+.12+.29*smooth(.397,.11,t)
  const ankle=outside*bell((t-.215)/.118)*(bell(turn/.189)-.57*bell((turn-.26)/.166)-.46*bell((turn+.27)/.153))
  const shaft=front*bell((a-crest+.33)/.21)
  // First-order sliding border: the derivative of a soft ridge lets
  // the lip travel with the insertion without resampling the skin.
  // Opposite slopes above and below keep a plane, not another belly.
  const u=border/.066
  const slope=2.7*back*bell((Math.abs(a)-.57)/.41)*bell(u)
  const gap=Math.abs(a+.023)
  // Shortening brings the shoulders up, one on each side of the
  // central seam. Keep the separation broad at the proximal end.
  const roll=2*(inner*(t-peaks.medial)+outerHead*(t-peaks.lateral))/.173**2
  const ray=(a-crest)/.19
  // Roll both flanks into the active tibialis anterior. A second front
  // weight confines the excursion to the belly, clear of the ankle.
  const belly=tibial*front*(1-2*across*across)
  const activeModes={
    innerRim,outerRim,
    lip:slope*u+1.17*(inner+outerHead)-.68*cleft-.72*waist,
    shift:roll-slope*(1-2*u*u)/.066,outerMix:side,
    channel:back*smooth(.44,.31,t)*(bell(gap/.24)-.8*bell((gap-.46)/.19)),
    tibial:.98*tibial-.79*shaft,
    strap:smooth(.52,.25,t)*smooth(.16,.69,b)*bell(ray)*(1-1.7*ray*ray)+2*belly,
    fibular:.92*fibular-.81*groove,longus,brevis,rock,ankle,
    inner:.091*inner-.047*cleft+.054*rim*(1-side),
    outer:.083*outerHead-.047*cleft+.054*rim*side,
    deep:.069*sole-.018*waist+.048*apron-.019*groove,
    cord:tendon,front:.089*tibial-.031*shaft,side:.081*fibular-.032*groove,
    // Preserve the resting planes when a contraction subsides or the
    // editor switches between a held pose and the start of a clip.
    planes:.023*inner+.020*outerHead-.019*cleft+.022*rim+.016*apron
      +.018*tendon+.015*tibial-.012*shaft+.014*fibular-.015*groove
  }
  return {staticModes:[calfRelief,shinRelief,.082*tendon],activeModes}
}
