import {HEAD} from '../head/archive.js'
import {framePoints} from '../head/projection.js'

export const headLandmarks={
  forehead:2949,chin:2970,noseBridge:2935,
  left:{cheek:9958,eyeOuter:3891,cheekbone:9921,earTop:8143,hinge:22111},
  right:{cheek:15954,eyeOuter:820,cheekbone:15919,earTop:14121,hinge:19098}
}
export const headRanges=[[0,HEAD]]
export const frameVertices=framePoints(headLandmarks)
