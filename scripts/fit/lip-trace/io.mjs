import fs from 'node:fs'
import {unzipSync,zipSync,strFromU8,strToU8} from 'fflate'

export function checkTrace(lines,grid){
  const n=lines?.[0]?.length
  const vector=(v,size)=>Array.isArray(v)&&v.length===size&&v.every(Number.isFinite)
  if(!Array.isArray(lines)||lines.length!==3||!(n>=50&&n<=8192)||
    !lines.every(line=>Array.isArray(line)&&line.length===n&&line.every(p=>vector(p,3)))||
    !Array.isArray(grid)||grid.length!==41||!grid.every(row=>vector(row,n)))
    throw Error('Expected three finite XYZ contours and 41 matching depth rows')
  const [upper,seam,lower]=lines
  for(let i=0;i<n;i++){
    if(lines.some((line,k)=>line[i][0]!==upper[0][0]+i||Math.abs(line[i][2]-grid[20*k][i])>.001)||
       upper[i][1]<seam[i][1]||seam[i][1]<lower[i][1])throw Error('Crossed or unregistered lip traces')
    if((i===0||i===n-1)&&upper[i][1]!==lower[i][1])throw Error('Both lips must meet at each corner')
  }
  const i=Math.floor(n/2)
  if(upper[i][1]<=seam[i][1]||seam[i][1]<=lower[i][1])throw Error('Missing central lip height')
}

// Keep all wardrobe data, identity controls outside the solve and assets intact.
// Never write to the supplied project or imply that a preview has been accepted.
export function writeCandidate(result){
  const files=unzipSync(fs.readFileSync('baseline.humanoit'))
  const project=JSON.parse(strFromU8(files['project.json']))
  for(const k of ['values','anatomy','precision'])project.head[k]=result.head[k]
  files['project.json']=strToU8(JSON.stringify(project))
  delete files['thumbnail.jpg']
  const options={flag:'wx',mode:0o600}
  fs.writeFileSync('result.json',JSON.stringify(result),options)
  fs.writeFileSync('candidate.humanoit',zipSync(files,{level:1}),options)
}
