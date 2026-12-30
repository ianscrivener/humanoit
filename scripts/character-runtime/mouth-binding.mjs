// The procedural mesh is in dental space (metres). Locate the articulation
// controls there too, using the installed rig's centimetre bind positions.
function landmarks({jointNames,bindOrigin,fit}){
  function joint(name){
    const id=jointNames.indexOf('FACIAL_'+name)
    if(id<0)throw Error('Missing oral control '+name)
    const [x,y,z]=[0,4,8].map(i=>(fit[i]*bindOrigin[3*id]+fit[i+1]*bindOrigin[3*id+1]+
      fit[i+2]*bindOrigin[3*id+2]+fit[i+3])*.01)
    if(![x,y,z].every(Number.isFinite))throw Error('Invalid oral control '+name)
    return {id,x,y,z}
  }
  const sections=[1,2,3,4].map(n=>({
    core:joint('C_Tongue'+n),
    left:joint('L_TongueSide'+n),right:joint('R_TongueSide'+n),
    upper:n<4&&joint('C_TongueUpper'+n),lower:n===3&&joint('C_TongueLower3')
  }))
  const roof=joint('C_TeethUpper').y,floor=joint('C_TeethLower').y
  if(!(roof>floor)||sections.some(({core,left,right,upper,lower},i)=>{
    const centre=(left.y+right.y)/2
    return left.x<=core.x||right.x>=core.x||upper&&upper.y<=centre||lower&&lower.y>=centre||
      i>0&&core.z<=sections[i-1].core.z
  }))throw Error('Invalid oral control order')
  return {sections,roof,floor,jaw:joint('C_Jaw'),root:joint('C_FacialRoot')}
}

function ease(t){
  const s=Math.min(1,Math.max(0,t))
  return s*s*(3-2*s)
}

// Anchor the root to the mandible. The rear tongue controls can otherwise
// travel farther than the midsection on protrusion, folding it over itself.
// Each moving section shares its weight between the core, one flank and
// either the dorsal or lower pad. The two flanks never fight at the midline.
export function bindMouth(head,{positions,tongueCount}){
  const count=positions.length/3
  if(!Number.isInteger(count)||!Number.isInteger(tongueCount)||tongueCount<1||tongueCount>=count||
     !positions.every(Number.isFinite))throw Error('Invalid mouth surface')
  const {sections,roof,floor,jaw,root}=landmarks(head)
  const start=sections[0].core.z,spread=.22*(sections[3].core.z-start)
  return Array.from({length:count},(_,i)=>{
    const x=positions[3*i],y=positions[3*i+1],z=positions[3*i+2]
    const row=[]
    function add(joint,weight){
      if(weight>0)row.push([joint.id,weight])
    }
    function section({core,left,right,upper,lower},weight){
      const side=x>=core.x?left:right
      const lateral=.62*ease((x-core.x)/(side.x-core.x))
      const centre=(left.y+right.y)/2
      const pad=y>centre?upper:lower
      const vertical=pad ? .46*ease((y-centre)/(pad.y-centre)) : 0
      add(side,weight*lateral)
      add(pad,weight*(1-lateral)*vertical)
      add(core,weight*(1-lateral)*(1-vertical))
    }
    if(i<tongueCount){
      // Overlap successive controls smoothly. A hard cutoff between
      // neighbouring zones produces folds in a tight bend or twist.
      const depth=z+.003*ease((z-sections[2].core.z)/.015)
      const weights=sections.map(({core})=>Math.exp(-.5*((depth-core.z)/spread)**2))
      const total=weights.reduce((sum,w)=>sum+w)
      if(!total)throw Error('Tongue outside oral control range')
      const reach=(z-start)/(sections[2].core.z-start)
      const free=ease(.18+.82*reach)
      sections.forEach((s,k)=>section(s,free*weights[k]/total))
      add(jaw,1-free)
    }else{
      // The palate follows the skull and the floor follows the jaw. Leave
      // the rigid dental attachments exclusively to the crown generator.
      const fixed=ease((y-floor)/(roof-floor))
      add(root,fixed)
      add(jaw,1-fixed)
    }
    return row.sort((a,b)=>b[1]-a[1])
  })
}
