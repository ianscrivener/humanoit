import {h} from './init.mjs'
import {point} from '../../../src/precision/solve/surface.js'
import {lipSeam} from '../../../src/lips/seam.js'
import {lipRims} from '../../../src/head/lip-shape.js'
const mirror=a=>[...a.slice(1).reverse().map(i=>h.mirrorVertex(i)),...a]
export const loops=[lipRims.upper,...lipSeam,lipRims.lower].map(mirror)
export const pt=(q,i)=>point(q,i).toArray()
