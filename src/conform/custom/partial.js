// For an interior closest point the separation is normal to the triangle.
// Near a hole or cut edge it can run mostly along the surface instead.
// Do not collapse the missing cheek onto a border or the back onto the face.
// The raw distance report still includes rejected regions.
export function supportedSurface(positions,k,normals,{point,normal}){
  const facing=normals[k]*normal.x+normals[k+1]*normal.y+normals[k+2]*normal.z
  if(!(facing>0))return false
  const x=positions[k]-point.x,y=positions[k+1]-point.y,z=positions[k+2]-point.z
  const axial=x*normal.x+y*normal.y+z*normal.z
  return 2*axial*axial>=x*x+y*y+z*z
}
