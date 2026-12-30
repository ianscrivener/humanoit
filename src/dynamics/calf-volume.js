import {tissueActivity,regionalDrive} from './tissue-activity.js'
import {calfCage} from './calf-cage.js'
import {tissueMesh} from './tissue-mesh.js'
import {bindContact} from './calf-contact.js'

export function calfVolume(leg,padding=0,{sides=16,rows=16,sliding=false}={}){
  const {section}=leg
  const {nodes,cells,node,embed}=calfCage(leg,padding,sides,rows,sliding)
  const mesh=tissueMesh(nodes,cells)
  // flux accumulates twice the incident projected triangle areas, with
  // one third per vertex. Coincident seam copies do not add contact area.
  const points=leg.points.map(pt=>({k:pt.k,...embed(pt),area:Math.abs(pt.flux)/6,p:[0,0,0]}))
  function simulate(positions,space,ankle,{stiffness=1,previous,dt=0,probe,obstacles,
    acceleration=[0,0,0],iterations=45}={}){
    const {up,front,out}=space
    for(const {p,k} of points){
      const x=positions[k]-space.ankle.x,y=positions[k+1]-space.ankle.y,z=positions[k+2]-space.ankle.z
      p[0]=x*out.x+y*out.y+z*out.z
      p[1]=x*up.x+y*up.y+z*up.z
      p[2]=x*front.x+y*front.y+z*front.z
    }
    const state=tissueActivity(ankle)
    const {activation,strain}=regionalDrive(nodes,state)
    let tool
    if(probe){
      const {angle=0,t=.63,radius=.027}=probe
      const [cx,cz]=section(t)
      tool={...probe,radius,origin:[cx,t*space.length,cz],axis:[Math.sin(angle),0,-Math.cos(angle)]}
    }
    const contact=bindContact(points,mesh.rest.length,tool,obstacles,previous)
    const solution=mesh.solve({activation,strain,stiffness,contact,iterations,previous,dt,acceleration})
    const x=solution.displacement
    let peak=0
    for(const {ids,w,k,p} of points){
      let a=0,b=0,c=0
      for(let i=0;i<4;i++){
        const l=ids[i]
        a+=w[i]*x[l];b+=w[i]*x[l+1];c+=w[i]*x[l+2]
      }
      // Close the thin compliant interface at the displayed surface.
      // The reporting layer keeps the uncorrected cage/skin offset.
      if(contact){
        const q=contact.surface(p,a,b,c,solution.contact.depth)
        a=q[0];b=q[1];c=q[2]
      }
      peak=Math.max(peak,Math.sqrt(a*a+b*b+c*c))
      positions[k]+=out.x*a+up.x*b+front.x*c
      positions[k+1]+=out.y*a+up.y*b+front.y*c
      positions[k+2]+=out.z*a+up.z*b+front.z*c
    }
    solution.peak=peak
    return solution
  }
  return {simulate,mesh,nodes,node,sides,rows}
}
