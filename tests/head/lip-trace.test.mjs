import assert from 'node:assert/strict'
import test from 'node:test'
import {checkTrace} from '../../scripts/fit/lip-trace/io.mjs'

function sample(){
  const grid=Array.from({length:41},(_,j)=>Array.from({length:51},(_,i)=>Math.min(i,50-i)*(1+Math.abs(j-20)/20)))
  const lines=[0,20,40].map(j=>grid[j].map((z,i)=>[i,(20-j)*Math.min(i,50-i)/50,z]))
  return {lines,grid}
}

test('closed lip trace accepts matching curves and depth grid',()=>{
  const {lines,grid}=sample()
  checkTrace(lines,grid)
})

test('lip trace rejects reversed rims, open corners, missing depth and mismatched coordinates',()=>{
  for(const change of [
    a=>{a[0][12][1]=-3},a=>{a[0][0][1]=1},(_,g)=>{g[8][10]=NaN},
    a=>{a[1][5][0]++},(_,g)=>{g[20][3]++},(_,g)=>g.pop()
  ]){
    const {lines,grid}=sample()
    change(lines,grid)
    assert.throws(()=>checkTrace(lines,grid))
  }
})
