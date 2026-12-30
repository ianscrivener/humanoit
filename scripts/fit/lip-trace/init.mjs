import fs from 'node:fs'
import {rig,read} from '../../qa/shape.mjs'
import {calculate} from '../../../src/app/models.js'
import {readProject} from '../../../src/app/storage.js'
import {loadEpicPresets} from '../../../src/presets/epic.js'
import {headOffset,inHeadFrame} from '../../../src/precision/solve/surface.js'
import {lipField} from '../../../src/portrait/vermilion.js'
const data=await rig();await data.enableReference()
const h=await data.enableHead({bytes:await read('public/head/model-v1.bin')});await h.enableCreator()
const s=await readProject(fs.readFileSync('baseline.humanoit'),await loadEpicPresets(data),{faceOnly:true})
if(s.engine!=='epic'||!s.head)throw Error('A native Creator head is required')
const head={...s.head,precision:s.head.precision??{version:1,strength:1,points:{}}}
if(head.precision.version!==1||!head.precision.strength)throw Error('An active precision layer is required')
const m=calculate(data,s),positions=m.restBodyPositions,offset=headOffset(positions,data.anchor)
const pose=settings=>inHeadFrame(h.apply({positions},s.look.faceFidelity?{...settings,faceFidelity:true}:settings).positions,offset)
const p=pose(head).slice(),field=lipField(data).array
export {s,h,data,pose,head,p,field}
