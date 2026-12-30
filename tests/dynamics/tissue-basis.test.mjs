import test from 'node:test'
import assert from 'node:assert/strict'
import {rowStart,solve} from '../../src/dynamics/tissue-basis.js'

// Scalar reference. The modal basis depends on subtraction order, not
// just a small residual. Compare the factor as well as both sets of loads.
function scalar(a,n,w,rhs,second){
  for(let i=0;i<n;i++){
    const begin=Math.max(0,i-w+1),r=rowStart(i,w)
    if(!second)for(let j=begin;j<=i;j++){
      const s=rowStart(j,w)
      let v=a[r+j]
      for(let k=begin;k<j;k++)v-=a[r+k]*a[s+k]
      if(j===i&&!(v>0))return false
      a[r+j]=j===i?1/Math.sqrt(v):v*a[s+j]
    }
    for(const b of rhs){
      for(let j=begin;j<i;j++)b[i]-=a[r+j]*b[j]
      b[i]*=a[r+i]
    }
  }
  for(let i=n-1;i>=0;i--)for(const b of rhs){
    const r=rowStart(i,w)
    b[i]*=a[r+i]
    for(let j=Math.max(0,i-w+1);j<i;j++)b[j]-=a[r+j]*b[i]
  }
  return true
}

test('grouped band solves keep the scalar factor, loads and pivot failures exact',()=>{
  for(const [n,w,bad] of [[1,1],[6,3],[9,4],[15,9],[24,12],[23,14],[15,9,10]]){
    const a=new Float64Array(n*w)
    for(let i=0;i<n;i++)for(let j=Math.max(0,i-w+1);j<=i;j++){
      a[rowStart(i,w)+j]=i===j?(i===bad?-1:2*w):Math.sin(7*i+13*j)/3
    }
    const expected=a.slice()
    for(const count of [23,11]){
      const rhs=Array.from({length:count},(_,h)=>Float64Array.from({length:n},(_,i)=>(i-h)/(h+3)))
      const ref=rhs.map(b=>b.slice()),reuse=count===11
      if(n===9){rhs[1]=rhs[0];ref[1]=ref[0]}
      const ok=scalar(expected,n,w,ref,reuse)
      assert.equal(ok,bad==null)
      assert.equal(solve(a,n,w,rhs,reuse),ok)
      assert.deepEqual(a,expected)
      assert.deepEqual(rhs,ref)
      if(!ok)break
    }
  }
})
