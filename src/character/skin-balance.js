// Skin rows are sorted strongest first. Transfer a small amount of influence
// toward the group closer to the fitted point, keeping every rank and tie.
// A whole step at the largest weight is representable at all smaller weights.
export function balanceSkinRow(mesh,joints,vertex,ids,w,start,end){
  if(end-start<2)return 0
  let cut=start+1
  while(cut<end&&w[cut]===w[start])cut++
  if(cut===end)return 0
  const h=cut-start,l=end-cut,k=3*vertex
  let near=0,far=0
  for(let i=start;i<end;i++){
    const j=3*ids[i]
    const d=(mesh[k]-joints[j])**2+(mesh[k+1]-joints[j+1])**2+(mesh[k+2]-joints[j+2])**2
    if(i<cut)near+=d
    else far+=d
  }
  // The first-rank group gets l steps per member, the rest give up h each.
  // Select the outward direction at a near tie if narrowing it would swap ranks.
  // Reserve two extra rounding units for the learned prediction and the
  // normalization step. Use the coarser grid when a share can cross 1/2.
  const step=3*(w[start]+3*l*2**-25>.5?2**-24:2**-25)
  const close=w[start]-w[cut]<=(h+l)*step
  const sign=far*h>=near*l||close?1:-1
  const up=sign*l*step,down=sign*h*step
  if(w[start]+up>=1||w[end-1]-down<=0||Math.fround(w[start]+up)!==w[start]+up)return 0
  for(let i=start;i<cut;i++)w[i]+=up
  for(let i=cut;i<end;i++)w[i]-=down
  return Math.max(h,l)*step
}
