import {z} from 'zod'
import {validAsset} from '../platform/project-file.js'

const turn=z.literal([0,90,180,270])
const pixel=z.int().min(0).max(899)
const count=z.int().nonnegative()
const mm=z.number().nonnegative()
const region=z.strictObject({
  n:count,mean:mm,p90:mm,withinMm:z.strictObject({'0.5':count,'1':count,'2':count})
})
const validation=z.record(z.string(),region)
const regression=z.strictObject({region:z.string(),metric:z.enum(['mean','p90']),increaseMm:mm,n:count})
const pose=z.strictObject({
  expression:z.union([z.string(),z.record(z.string(),z.number())]),
  measured:count,degenerate:count,low:count,reversed:count,min:z.number(),vertices:z.array(count).length(3)
})
const motion=z.strictObject({
  channel:z.literal('blink'),threshold:mm,steps:z.literal(101),extraPoses:count.min(16),
  flaggedSteps:count,worst:pose,flags:z.array(pose)
})
const stage={accepted:z.boolean(),reason:z.string()}
const volume=z.strictObject({
  pitchMm:mm,open:count,compared:count,clipped:z.boolean(),valid:z.boolean(),
  regions:z.record(z.string(),z.strictObject({iou:mm.max(1),missingMl:mm,extraMl:mm,unionMl:mm}))
})
export const detail=z.strictObject({
  before:volume,after:volume,triangles:z.strictObject({before:validation,after:validation}),
  passes:z.array(z.strictObject({...stage,mode:z.enum(['vault','fine']),added:count}))
})
const angle=z.strictObject({
  yaw:count,tilt:z.int(),clipped:z.boolean(),iou:mm.max(1).nullable(),common:count,
  depthMm:mm.nullable(),normalDeg:mm.nullable(),normals:count,patches:count,curvaturePerMm:mm.nullable(),edgeMm:mm.nullable(),missing:count,extra:count,
  peak:z.strictObject({x:count,y:count,mm:z.number()}).nullable()
})
const distances=z.record(z.string(),z.strictObject({n:count,meanMm:mm,p90Mm:mm}))
const summary=z.strictObject({
  measured:count,iou:mm.max(1).nullable(),depthMm:mm.nullable(),edgeMm:mm.nullable(),
  normalDeg:mm.nullable(),curvaturePerMm:mm.nullable(),worst:angle.nullable(),
  toScan:distances,fromScan:distances,sections:z.array(z.strictObject({y:z.number(),
    delta:z.strictObject({minX:z.number(),maxX:z.number(),minZ:z.number(),maxZ:z.number()}).nullable()}))
})
export const orbitSummary=z.strictObject({
  before:summary.nullable(),after:summary,regressions:z.array(z.strictObject({
    direction:z.enum(['toScan','fromScan']),region:z.string(),increaseMm:mm.nullable()
  }))
})
const orbit=orbitSummary.extend({angles:z.array(angle).length(42)})
const image=z.strictObject({mimeType:z.literal('image/png'),data:z.string().min(1).max(8*1024*1024)})
// Seven alignment marks, then six optional mouth and nose marks in order.
const marks=z.array(z.tuple([pixel,pixel])).refine(a=>a.length===7||a.length===13,'Use seven marks, or thirteen with the mouth and nose')
const fitId=z.uuidv4(),overviewId=z.uuidv4()
const maskId=z.uuidv4(),fieldId=z.uuidv4(),vertex=count.max(24048)
const view=z.enum(['front','left','right','under'])
const brush={radiusMm:z.number().min(.1).max(100).optional(),strength:z.number().min(-1).max(1).optional()}
const coordinate=z.number().min(0).max(899)
const stroke=z.union([
  z.strictObject({vertex,...brush}),
  z.strictObject({vertices:z.array(vertex).min(1).max(1024),...brush}),
  z.strictObject({view,points:z.array(z.tuple([coordinate,coordinate])).min(1).max(1024),...brush})
])
const residual=z.strictObject({samples:count,meanMm:mm,p90Mm:mm,maxMm:mm}).nullable()
const denseReport=z.strictObject({
  mode:z.enum(['scan','offsets']),eligible:count,matched:count,moved:count,maxMoveMm:mm,protectedMoveMm:mm,
  rejected:z.record(z.string(),count),applied:z.boolean(),reason:z.string().nullable(),
  frameCheck:z.strictObject({
    status:z.enum(['pass','mismatch','insufficient']),samples:count,heldOut:count,
    beforeMm:mm,afterMm:mm,displacementMm:mm,rotationDeg:mm,
    scale:z.number().positive(),improvedFraction:z.number().min(0).max(1)
  }).optional(),
  evidence:z.strictObject({probes:count,hits:count,corroborated:count,recovered:count,excluded:z.record(z.string(),count)}).optional(),
  regions:z.record(z.string(),z.strictObject({eligible:count,matched:count,rejected:z.record(z.string(),count),
    before:residual,after:residual})).optional(),
  before:residual,after:residual,guard:z.strictObject({
    clean:z.boolean(),poses:count.optional(),restorations:count.optional(),minRatio:z.number().optional(),vertices:z.array(vertex).length(3).optional(),
    expression:pose.shape.expression.optional(),contacts:z.record(z.string(),count).nullable().optional()
  })
})
// Accept exactly the frozen registration fields the private CLI writes.
// Reproject the supplied marks in the worker before using this transform.
const triple=z.tuple([z.number(),z.number(),z.number()])
const scanFrame=z.strictObject({sha256:z.string().regex(/^[a-f0-9]{64}$/),turn,
  registration:z.strictObject({matrix:z.array(z.number()).length(16),offset:triple,rms:mm.optional(),
    landmarks:z.array(z.strictObject({i:vertex,target:triple})).max(13).optional()})})
export const commands={
  humanoit_head_mask:{
    description:'Preview the dense skin mask on the current neutral head. Teal is editable. All strokes use these 900 × 900 top-left pixels or welded head vertices. Positive strength paints, negative erases. Anatomical limits and artist pins always win. Optional weightsU8 is base64 for 24,049 unsigned bytes. Replaces the last mask and pending fit. Requires control, project files and captures.',
    inputSchema:z.strictObject({
      view:view.default('front'),start:z.enum(['full','empty']).default('full'),
      featherMm:z.number().min(1).max(30).default(6),lips:mm.max(1).default(.9),
      strokes:z.array(stroke).max(128).default([]),pins:z.array(vertex).max(24049).optional(),
      weightsU8:z.string().length(32068).regex(/^[a-zA-Z0-9+/]{32066}==$/).optional()
    }).refine(a=>a.strokes.reduce((n,s)=>n+(s.points?.length??s.vertices?.length??1),0)<=8192),
    outputSchema:z.strictObject({maskId,view,eligible:count,feathered:count,mmPerPixel:mm,image})
  },
  humanoit_stage_head_field:{
    description:'Stage signed XYZ residuals on the latest mask. Send 24,049 welded vertices in order, little-endian int16 micrometres, up to 8 mm per vector. Split base64 at 49,152 characters. Send part 0 without fieldId and parts 1–3 with the returned fieldId. No project edits. Requires control and project files.',
    inputSchema:z.strictObject({maskId,part:count.max(3),fieldId:fieldId.optional(),data:z.string().min(1).max(49152)}),
    outputSchema:z.strictObject({fieldId,part:count.max(3),received:count.min(1).max(4),complete:z.boolean()})
  },
  humanoit_fit_dense_head:{
    description:'Preview a baked correction to the existing neutral face. Supply maskId plus either overviewId and seven or thirteen scan marks in humanoit_fit_head order, or a completed fieldId. Supply frame from a prior dense preview or the CLI registration.json to preserve a measured transform. The scan, wearable head, marks and surface alignment are rechecked before fitting. If dense.frameCheck reports a mismatch or insufficient evidence, check the scan orientation and marks. Review residuals, protected movement, pose checks and the heatmap. A null fitId cannot be applied. Only humanoit_apply_head_fit edits the project. Requires control, project files and captures.',
    inputSchema:z.strictObject({
      maskId,overviewId:overviewId.optional(),marks:marks.optional(),frame:scanFrame.optional(),fieldId:fieldId.optional(),
      strength:mm.max(1).default(1),maxDistanceMm:z.number().positive().max(8).default(4)
    }).refine(a=>a.fieldId?!a.marks&&!a.overviewId&&!a.frame:!!(a.overviewId&&a.marks)),
    outputSchema:z.strictObject({
      fitId:fitId.nullable(),dense:denseReport,motion,jaw:motion.extend({channel:z.literal('jawOpen'),steps:count}),
      addedPoints:z.literal(0),safetyFlags:z.array(z.string()),contacts:z.strictObject({poses:count,through:count,closure:count,intersections:count}).nullable(),
      alignmentRmsMm:mm.optional(),frame:scanFrame.optional(),initial:validation.optional(),final:validation.optional(),
      samples:count.optional(),excludedSamples:count.optional(),normalWarnings:count.optional(),
      regressions:z.array(regression).optional(),detail:detail.optional(),orbit:orbit.optional(),image:image.optional()
    })
  },
  humanoit_head_overview:{
    description:'Render an isolated head GLB or OBJ from Projects as the 900 × 900 Face Precision landmark image. Repeat with another turn until frontal. Include wizardId to publish this overview in Head and track its measured fit. Requires control, project files and captures.',
    inputSchema:z.strictObject({file:z.string().max(255).refine(validAsset),turn:turn.default(0),wizardId:z.uuid().optional()}),
    outputSchema:z.strictObject({
      overviewId,turn,labels:z.array(z.string()).length(7),
      image
    })
  },
  humanoit_fit_head:{
    description:'Preview editable head changes. guardMotion attempts a bounded eye rollback, refine adds up to 64 safe precision points. Both default off. On a verified bald scan use intensive:true for guarded multi-scale refinement up to 256 total, held-out triangle centres and masked 1 mm volume overlap. Intensive also returns a 42-view depth map, visible surface distances both ways, contour gaps, normal and curvature errors and section deltas. Requires captures for intensive. Inspect open rays, validity, skull and lips separately. Every candidate is checked across 101 blink steps and 16 other poses. A null fitId means no safe change. Supply seven [x,y] pixel pairs from the latest head overview, origin top left. Mark four eye corners from screen left to right, nose tip, nose base and front of chin. For a bald scan append six more pairs: left and right mouth corners, left and right nose edges, centers of the upper and lower lip borders. Compare reserved surface distances in mm by region, including regressions. Keep fitBite off unless jaw and dental changes are intended. Requires control and project files.',
    inputSchema:z.strictObject({
      overviewId,marks,fitBite:z.boolean().default(false),
      guardMotion:z.boolean().default(false),refine:z.boolean().default(false),intensive:z.boolean().optional()
    }),
    outputSchema:z.strictObject({
      fitId:fitId.nullable(),alignmentRmsMm:mm,initial:validation,sliders:validation,final:validation,
      guardMotion:z.strictObject({...stage,initialFlags:count,restored:z.record(z.string(),z.number())}).nullable(),
      refinement:z.strictObject({...stage,added:count.max(64),peakMm:mm.optional(),protectedMm:mm.optional()}).nullable(),
      orbit:orbit.optional(),image:image.optional(),detail:detail.optional(),addedPoints:count.max(256),motion,safetyFlags:z.array(z.string()),
      samples:count,excludedSamples:count,normalWarnings:count,regressions:z.array(regression),
      limits:z.array(z.string()),controls:count,stop:z.string()
    })
  },
  humanoit_verify_head:{
    description:'Measure the current editable head without changing it. Pass the overviewId from the intensive or dense scan fit to reuse the frozen scan registration after edits. For a new baseline use a fresh standalone overview and its seven marks. Returns 42 views, bidirectional surface distances, section deltas and a heatmap. Check scan quality and registration separately. Requires control, project files and captures.',
    readOnly:true,
    inputSchema:z.strictObject({overviewId,marks:marks.optional()}),
    outputSchema:z.strictObject({orbit,image,alignmentRmsMm:mm})
  },
  humanoit_apply_head_fit:{
    description:'Apply the latest reviewed isolated slider or baked head preview to the unchanged character. Undo restores the prior shape. Requires control and project files.',
    inputSchema:z.strictObject({fitId}),outputSchema:z.strictObject({fitId,applied:z.literal(true)})
  }
}
