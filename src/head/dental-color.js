import * as T from 'three'

// Shared linear vertex tints. Never include scene lighting in the export.
export function dentalColors(shape,color,s,slot,fidelity=false){
  const tint=new T.Color(slot?.color??0xffffff)
  const tooth=new T.Color().fromArray(s.TeethColor),gum=new T.Color().fromArray(s.GumColor)
  const plaque=new T.Color().fromArray(s.PlaqueColor),c=new T.Color(),gray=new T.Color()
  const white=s.Whiteness??0,tone=s.GumTone??0
  gum.multiply(new T.Color().lerp(tone<0?new T.Color(1.1,.45,.42):new T.Color(1.2,1.82,2),Math.abs(tone)))
  tooth.multiply(new T.Color().lerp(new T.Color(.693,.594,.434),Math.max(0,-white)))
  const strength=slot?.strength??0
  const amount=s.PlaqueAmount??0
  const coverage=Math.pow(amount,.27)
  // Tint the deposit independently from the underlying tooth pigment.
  // Even a neutral dye leaves a warm, light-absorbing film at the margin.
  if(fidelity)plaque.multiply(new T.Color(.89,.72,.49))
  for(const {start,gums,end} of shape.arches){
    for(let v=start;v<end;v++){
      c.fromArray(shape.colors,v*3)
      if(shape.tissue[4*v]===3){color.setXYZ(v,c.r,c.g,c.b);continue}
      if(v>=gums)c.multiply(gum)
      else{
        const shade=c.r
        if(white>0)c.lerp(gray.setRGB(shade,shade,shade),white*.877).multiplyScalar(1+white*.47)
        c.multiplyScalar(.863)
        c.multiply(tooth)
        if(amount>0){
          const dist=shape.tissue[v*4+3],level=shape.tissue[v*4+1],flank=Math.abs(shape.tissue[v*4+2])
          const risk=.20*(1-T.MathUtils.smoothstep(dist,.15,1.35))
            +.79*T.MathUtils.smoothstep(level,.076,.856)
            +.12*T.MathUtils.smoothstep(flank,.48,.98)
          const stain=coverage*T.MathUtils.smoothstep(risk,.48*(1-amount),.85+.11*amount)
          c.r*=1+stain*(plaque.r-1);c.g*=1+stain*(plaque.g-1);c.b*=1+stain*(plaque.b-1)
        }
      }
      if(slot?.color)c.lerp(tint,strength)
      color.setXYZ(v,c.r,c.g,c.b)
    }
  }
  color.needsUpdate=true
}
