// BLAKE3 in hash mode with a 32 byte result, written from the public
// specification. It verifies unpacked buffers against their package.
const IV=Uint32Array.of(0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19)
const CHUNK_START=1,CHUNK_END=2,PARENT=4,ROOT=8
const CHUNK=1024,BLOCK=64
// The message word order of the seven rounds, sixteen indices each.
const schedule=(()=>{
  const permutation=[2,6,3,10,7,0,4,13,1,11,12,5,9,14,15,8]
  const out=new Uint8Array(7*16)
  let order=Array.from({length:16},(_,i)=>i)
  for(let round=0;round<7;round++){
    out.set(order,16*round)
    order=permutation.map(i=>order[i])
  }
  return out
})()
const state=new Uint32Array(16)

function mix(a,b,c,d,x,y){
  state[a]+=state[b]+x
  let v=state[d]^state[a]
  state[d]=v>>>16|v<<16
  state[c]+=state[d]
  v=state[b]^state[c]
  state[b]=v>>>12|v<<20
  state[a]+=state[b]+y
  v=state[d]^state[a]
  state[d]=v>>>8|v<<24
  state[c]+=state[d]
  v=state[b]^state[c]
  state[b]=v>>>7|v<<25
}

// Writes the new chaining value into out. cv and out may be the same array.
function compress(cv,m,counter,length,flags,out){
  for(let i=0;i<8;i++)state[i]=cv[i]
  for(let i=0;i<4;i++)state[8+i]=IV[i]
  state[12]=counter
  state[13]=counter/2**32
  state[14]=length
  state[15]=flags
  for(let r=0;r<112;r+=16){
    mix(0,4,8,12,m[schedule[r]],m[schedule[r+1]])
    mix(1,5,9,13,m[schedule[r+2]],m[schedule[r+3]])
    mix(2,6,10,14,m[schedule[r+4]],m[schedule[r+5]])
    mix(3,7,11,15,m[schedule[r+6]],m[schedule[r+7]])
    mix(0,5,10,15,m[schedule[r+8]],m[schedule[r+9]])
    mix(1,6,11,12,m[schedule[r+10]],m[schedule[r+11]])
    mix(2,7,8,13,m[schedule[r+12]],m[schedule[r+13]])
    mix(3,4,9,14,m[schedule[r+14]],m[schedule[r+15]])
  }
  for(let i=0;i<8;i++)out[i]=state[i]^state[i+8]
}

export function blake3(data){
  const words=new Uint32Array(16),stack=[]
  const view=new DataView(data.buffer,data.byteOffset,data.length)
  const chunks=Math.max(1,Math.ceil(data.length/CHUNK))
  const parent=(left,right,flags)=>{
    words.set(left)
    words.set(right,8)
    const out=new Uint32Array(8)
    compress(IV,words,0,BLOCK,PARENT|flags,out)
    return out
  }
  let cv
  for(let chunk=0;chunk<chunks;chunk++){
    const start=chunk*CHUNK,end=Math.min(data.length,start+CHUNK)
    const blocks=Math.max(1,Math.ceil((end-start)/BLOCK))
    cv=IV.slice()
    for(let block=0;block<blocks;block++){
      const at=start+block*BLOCK,length=Math.min(BLOCK,end-at)
      if(length===BLOCK)for(let i=0;i<16;i++)words[i]=view.getUint32(at+4*i,true)
      else{
        words.fill(0)
        for(let i=0;i<length;i++)words[i>>2]|=data[at+i]<<8*(i&3)
      }
      const flags=(block?0:CHUNK_START)|(block===blocks-1?CHUNK_END|(chunks===1?ROOT:0):0)
      compress(cv,words,chunk,length,flags,cv)
    }
    if(chunk===chunks-1)break
    // Join every subtree which this chunk completes.
    for(let total=chunk+1;total%2===0;total/=2)cv=parent(stack.pop(),cv,0)
    stack.push(cv)
  }
  while(stack.length)cv=parent(stack.pop(),cv,stack.length?0:ROOT)
  const out=new Uint8Array(32),result=new DataView(out.buffer)
  for(let i=0;i<8;i++)result.setUint32(4*i,cv[i],true)
  return out
}
