import {CanvasTexture,SRGBColorSpace} from 'three'

// Diagrammatic fascicles, not a measured fibre field. UVs move with the
// transverse rings; do not generate a new pattern or slide it during a pose.
function fascicles(layer){
  const canvas=document.createElement('canvas')
  const w=canvas.width=384,h=canvas.height=896
  const ctx=canvas.getContext('2d')
  const tendon=layer==='achilles'||layer==='tendon'
  const head=layer==='medial'||layer==='lateral'
  const reverse=layer==='lateral'
  let seed=767
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  if(reverse){ctx.translate(w,0);ctx.scale(-1,1)}
  const base=ctx.createLinearGradient(0,0,w,0)
  const colors=tendon?['#94766a','#ead3b7','#fff4da','#d3b9a5','#988176']:
    ['#4f191f','#993032','#b9473c','#98302c','#561622']
  colors.forEach((c,i)=>base.addColorStop(i/4,c))
  ctx.fillStyle=base;ctx.fillRect(0,0,w,h)
  const lean=head?.26:layer==='soleus'?.66:tendon?.08:.17
  function strand(x,shift,width,color){
    ctx.lineWidth=width
    ctx.strokeStyle=color
    ctx.beginPath()
    ctx.moveTo(w*x,0)
    const angle=lean*(.46-x)+(head?.105:0)
    ctx.bezierCurveTo(w*(x-angle*.51+shift),.36*h,w*(x+angle*1.08+shift),.57*h,w*(x+angle),h)
    ctx.stroke()
  }
  for(let i=0;i<88;i++){
    const x=(i-6+noise())/76,shift=(noise()-.5)*.038
    strand(x,shift,4+6*noise(),'rgba(54,17,15,.12)')
    strand(x-.006,shift,2,'rgba(255,204,158,.22)')
    for(let k=0;k<7;k++){
      strand(x+(noise()-.5)*.027,shift,noise()+.3,noise()<.5?'rgba(255,235,193,.37)':'rgba(43,8,14,.35)')
    }
  }
  if(!tendon){
    // Narrow pale tongues at the seam, broadening toward the attachments.
    // Stagger the ends of adjacent bundles rather than drawing a level cuff.
    for(const top of [false,true]){
      ctx.save()
      if(!top){ctx.translate(0,h);ctx.scale(1,-1)}
      for(let i=0;i<360;i++){
        const x=i/359,s=x-.5
        const envelope=head?(top?.19+.3*x*x:.095+.14*(1-x)**3+.37*x**5):
          layer==='soleus'?(top?.085+.14*Math.abs(s):.21+.36*Math.exp(-s*s*32)):.14+.14*Math.abs(s)
        const y=h*envelope*(.65+.15*Math.sin(18*x)+.47*noise())
        const fade=ctx.createLinearGradient(0,0,0,y)
        fade.addColorStop(0,'rgba(255,246,215,.79)')
        fade.addColorStop(.33,'rgba(250,224,201,.38)')
        fade.addColorStop(1,'rgba(238,208,186,0)')
        ctx.strokeStyle=fade;ctx.lineWidth=1+noise()*3;ctx.beginPath()
        ctx.moveTo(x*w,0)
        ctx.quadraticCurveTo(w*(x+s*.12),y*.62,w*(x+.19*s+.06*(noise()-.5)),y)
        ctx.stroke()
      }
      ctx.restore()
    }
  }
  const map=new CanvasTexture(canvas)
  map.colorSpace=SRGBColorSpace
  map.anisotropy=4
  return map
}

// Owned solely by this inspector. Scalar overlays must remain quantitative.
export function lowerLegMaterials(){
  const maps=new Map()
  function paint(material,part,enabled){
    if(!part.uv||!['muscle','tendon'].includes(part.kind))return
    const id=part.layer??part.kind
    if(enabled&&!maps.has(id))maps.set(id,fascicles(id))
    const map=enabled?maps.get(id):null
    if(map)material.color.setHex(0xffffff)
    if(map===material.map)return
    material.map=material.bumpMap=map
    material.bumpScale=.000038
    material.roughness=map?.51:.65
    material.needsUpdate=true
  }
  function dispose(){
    for(const texture of maps.values())texture.dispose()
    maps.clear()
  }
  return {paint,dispose}
}
