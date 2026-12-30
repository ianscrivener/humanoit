// Both the authored pose and the body solver blend affine joint
// transforms. Keep the original sparse order and all twelve coefficients:
// nonuniform scale higher in the hierarchy can introduce shear.
// Input and output may alias; each vertex reads just its own triple.
export function bindDeform(joints){
  const matrices=joints.map(m=>m.elements)
  return function deform({offsets,jointIds,weights},src,out){
    for(let i=0,k=0;k<src.length;i++,k+=3){
      const x=src[k],y=src[k+1],z=src[k+2]
      let u=0,v=0,w=0
      for(let h=offsets[i];h<offsets[i+1];h++){
        const m=matrices[jointIds[h]],f=weights[h]
        u+=f*(m[0]*x+m[4]*y+m[8]*z+m[12])
        v+=f*(m[1]*x+m[5]*y+m[9]*z+m[13])
        w+=f*(m[2]*x+m[6]*y+m[10]*z+m[14])
      }
      out[k]=u;out[k+1]=v;out[k+2]=w
    }
  }
}
