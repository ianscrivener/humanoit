// One WebGL2 vertex per analytically clipped footprint. Intersect the
// centroid ray with the swept taper. The CPU still integrates the area
// and resolves opacity in the original front-to-back order.
const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec4 origin; // centroid-relative x,y and start height,radius
layout(location=1) in vec4 delta;
layout(location=2) in vec2 limits;
uniform vec2 slab;
out vec3 hit;

float heightAt(float t, float A, float B, float C) {
  return delta.z*t+sqrt(max(0.,C-(A*t+2.*B)*t));
}
void main(){
  gl_Position=vec4(0.,0.,0.,1.);
  float planar=dot(delta.xy,delta.xy);
  float A=planar-delta.w*delta.w;
  float B=dot(origin.xy,delta.xy)-origin.w*delta.w;
  float C=origin.w*origin.w-dot(origin.xy,origin.xy);
  float D=A*C+B*B;
  float norm=A+delta.z*delta.z;
  float t;
  if(abs(A)>1.e-14 && D>=0. && norm>1.e-14)
    t=clamp((-B+delta.z*sqrt(D/norm))/A,limits.x,limits.y);
  else
    t=heightAt(limits.y,A,B,C)>heightAt(limits.x,A,B,C)?limits.y:limits.x;
  float depth=clamp((slab.y-origin.z-heightAt(t,A,B,C))/(slab.y-slab.x),0.,1.);
  // Re-evaluate near-tangent rays in double precision when subtraction
  // could have erased the discriminant or the tapered quadratic term.
  float scale=planar+delta.w*delta.w;
  float err=scale*(dot(origin.xy,origin.xy)+origin.w*origin.w);
  if(abs(A)<1.e-5*scale || abs(D)<1.e-5*err || isnan(t) || isnan(depth))t=-1.;
  hit=vec3(t,depth,float(gl_VertexID+1));
}`

// Isolate transform feedback from the editor renderer and its binding cache.
// The caller owns a short-lived queue and resolves each batch before reuse.
function feedback(lo,hi,capacity){
  const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(1,1):null
  const gl=canvas?.getContext('webgl2',{antialias:false,depth:false})
  if(!gl)throw Error('WebGL2 transform feedback unavailable')
  const release=()=>gl.getExtension('WEBGL_lose_context')?.loseContext()
  try{
    const program=gl.createProgram()
    function shader(kind,code){
      const sh=gl.createShader(kind)
      gl.shaderSource(sh,code)
      gl.compileShader(sh)
      gl.attachShader(program,sh)
      gl.deleteShader(sh)
    }
    shader(gl.VERTEX_SHADER,vertex)
    shader(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;out vec4 c;void main(){c=vec4(0.);}')
    gl.transformFeedbackVaryings(program,['hit'],gl.INTERLEAVED_ATTRIBS)
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Projection shader unavailable')
    gl.useProgram(program)
    gl.uniform2f(gl.getUniformLocation(program,'slab'),lo,hi)
    const input=gl.createBuffer(),output=gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER,input)
    gl.bufferData(gl.ARRAY_BUFFER,capacity*40,gl.STREAM_DRAW)
    for(let k=0;k<3;k++){
      gl.enableVertexAttribArray(k)
      gl.vertexAttribPointer(k,k===2?2:4,gl.FLOAT,false,40,16*k)
    }
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,output)
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER,capacity*12,gl.STREAM_READ)
    gl.enable(gl.RASTERIZER_DISCARD)
    function draw(source,target,offset,n){
      gl.bufferSubData(gl.ARRAY_BUFFER,0,source,10*offset,10*n)
      gl.beginTransformFeedback(gl.POINTS)
      gl.drawArrays(gl.POINTS,0,n)
      gl.endTransformFeedback()
      target.fill(NaN,3*offset,3*(offset+n))
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER,0,target,3*offset,3*n)
      if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('Projection readback failed')
      for(let i=0;i<n;i++)if(target[3*(offset+i)+2]!==i+1)throw Error('Incomplete projection readback')
    }
    return {draw,dispose(){
      gl.deleteBuffer(input);gl.deleteBuffer(output)
      gl.deleteProgram(program)
      release()
    }}
  }catch(error){
    release()
    throw error
  }
}

export function projectionQueue(lo,hi,open=feedback){
  const capacity=65536
  const data=new Float32Array(capacity*10),result=new Float32Array(capacity*3),callbacks=[]
  const stats={backend:'gpu',rays:0,retries:0,refined:0}
  let device,limit=capacity
  function fallback(error){
    stats.backend='cpu'
    stats.reason=error.message
    device?.dispose()
    device=null
  }
  try{device=open(lo,hi,capacity)}catch(error){fallback(error)}
  function flush(){
    const count=callbacks.length
    // Commit only complete batches. At most two retries over the whole
    // job, both with smaller dispatches. A failed dispatch stays on CPU.
    for(let offset=0;device&&offset<count;){
      const n=Math.min(limit,count-offset)
      try{
        device.draw(data,result,offset,n)
        offset+=n
      }catch(error){
        if(stats.retries>=2||n===1){fallback(error);break}
        stats.retries++
        limit=Math.ceil(n/2)
      }
    }
    for(let i=0;i<count;i++){
      const t=result[3*i],depth=result[3*i+1]
      if(device&&t>=0&&t<=1&&depth>=0&&depth<=1){
        callbacks[i](t,depth);stats.rays++
      }else{
        callbacks[i]()
        stats.refined++
      }
    }
    callbacks.length=0
  }
  function submit(x,y,z,r,dx,dy,dz,dr,start,end,resolve){
    let i=callbacks.length*10
    data[i++]=x;data[i++]=y;data[i++]=z;data[i++]=r
    data[i++]=dx;data[i++]=dy;data[i++]=dz;data[i++]=dr
    data[i++]=start;data[i]=end
    callbacks.push(resolve)
    if(callbacks.length===capacity)flush()
  }
  return {submit,flush,stats,dispose(){device?.dispose();callbacks.length=0}}
}
