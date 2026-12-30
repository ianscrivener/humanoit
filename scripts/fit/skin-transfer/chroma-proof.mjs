// Matched screenshots, without enhancement or per-image colour transforms.
export function chromaProof(lab,base,candidate){
  const {width:w,height:h}=lab.front
  const size=Math.round(.68*w),dx=Math.round((w-size)*.5),dy=Math.round(.5*(h-size))
  const board=document.createElement('canvas')
  board.width=3*size+64;board.height=2*size+125
  const g=board.getContext('2d')
  g.fillStyle='#171a1f';g.fillRect(0,0,board.width,board.height)
  g.fillStyle='white';g.font='600 22px system-ui'
  for(const [i,k] of ['front','left'].entries()){
    const data=[lab[k].photo,base[i],candidate[i]]
    for(const [j,pixels] of data.entries()){
      const x=16+j*(size+16),y=48+i*(size+60)
      g.fillText(['REFERENCE','BEFORE','AFTER'][j]+' · '+(i?'LEFT PROFILE':'FRONT'),x,y-12)
      g.putImageData(new ImageData(new Uint8ClampedArray(pixels),w,h),x-dx,y-dy,dx,dy,size,size)
    }
  }
  return board.toDataURL('image/png').split(',')[1]
}
