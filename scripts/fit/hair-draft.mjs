// A private construction diagram. Show hidden routes too, before binding
// follicles to a wearer or spawning any followers.
import {parseLockRecipe} from '../../src/hair-studio/author.js'
import {envelope} from '../../src/hair-studio/design/sections.js'

const number=x=>Math.round(x*100)/100
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
export function hairDraft(recipe,spec){
  const {rows}=parseLockRecipe(recipe)
  const locks=rows.map(l=>({name:l.name,points:envelope(l)}))
  const explicit=new Set(spec.locks?.map(l=>l.name))
  // Both panels share the scalp origin and millimetre scale.
  let half=160,top=140,bottom=150
  for(const {points} of locks)for(const [x,y,z,rx,rz] of points){
    half=Math.max(half,Math.abs(x)+rx,Math.abs(z)+rz)
    top=Math.max(top,y);bottom=Math.max(bottom,-y)
  }
  for(const [y,a,b] of [...spec.front??[],...spec.profile??[]]){
    half=Math.max(half,Math.abs(a),Math.abs(b))
    top=Math.max(top,y);bottom=Math.max(bottom,-y)
  }
  half=Math.ceil(half)+20;top=Math.ceil(top)+44;bottom=Math.ceil(bottom)+20
  const w=4*half,h=top+bottom
  function view(label,offset,axis,sign,targets=[]){
    const sections=locks.map(({name,points})=>{
      const edge=side=>points.map(p=>number(sign*p[axis]+side*p[axis===0?3:4])+','+number(-p[1]))
      const tint=explicit.has(name)?'#35d6ac':'#89b5f6'
      return `<g stroke="${tint}"><title>${escape(name)}</title>
        <polygon points="${[...edge(-1),...edge(1).reverse()].join(' ')}" fill="${tint}" fill-opacity=".1" stroke-opacity=".4" stroke-width=".5"/>
        <polyline points="${edge(0).join(' ')}" fill="none" stroke-width=".65"/></g>`
    })
    const marks=targets.flatMap(([y,a,b])=>[a,b].map(x=>`<circle cx="${number(x*sign)}" cy="${number(-y)}" r="2" fill="#ffb869"/>`))
    return `<g transform="translate(${offset} ${top})">
      <text y="${22-top}" fill="white" font-family="sans-serif" font-size="13" text-anchor="middle">${label} · before contact</text>
      <path d="M -${half-10} 0 H ${half-10} M 0 -${top-32} V ${bottom-10}" stroke="#526074"/>
      <ellipse rx="${axis===0?84:105}" ry="111" fill="none" stroke="#a1aab7" stroke-dasharray="4 3"/>
      ${sections.join('\n')}${marks.join('\n')}</g>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${2*w}" height="${2*h}" viewBox="0 0 ${w} ${h}">
    <rect width="100%" height="100%" fill="#141c29"/>
    ${view('Front',half,0,1,spec.front)}
    ${view('Left profile',3*half,2,-1,spec.profile)}
  </svg>\n`
}
