import {detail as headDetail,orbitSummary} from './headfit-protocol.js'
import {z} from 'zod'
import {commands as controls} from './controls-protocol.js'
import {valid,validAsset} from '../platform/project-file.js'

const session={wizardId:z.uuid()}
const revision=z.int().nonnegative()
const edit={...session,revision}
const receipt=z.strictObject({id:z.uuid(),revision})
const copyFile=z.string().max(255).refine(file=>valid(file)&&file.endsWith('.humanoit'))
const nodeId=z.string().regex(/^(ideation|previews|head|body|hair|clothing|assembly|result|apparel-\d+)$/)
const slot=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).refine(key=>!key.startsWith('apparel-proof-')&&!['template','review-sheet','__proto__','prototype','constructor'].includes(key))
const title=z.string().trim().min(1).max(100)
const summary=z.string().max(500)
const agent=z.strictObject({
  id:z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),name:z.string().min(1).max(80),
  tokens:z.int().nonnegative().nullable(),summary
})
const text=z.string().max(16000)
const imageId=z.uuid()
const mimeType=z.enum(['image/png','image/jpeg','image/webp'])
const apparelId=z.string().regex(/^(clothing|apparel-\d+)$/)
const name=z.string().trim().min(1).max(80)
const findings=z.string().trim().min(1).max(2000)
const verdict=z.enum(['PASS','REWORK','UNVERIFIED'])
const brief={maker:name,layerIds:z.array(z.string().regex(/^[A-Za-z0-9_-]{1,80}$/)).max(64),
  features:z.array(name).max(32),weakest:name.optional()}
const review={role:z.enum(['critic','maker','lead']),reviewer:name,verdict,notes:findings,
  correction:findings.optional(),closes:z.array(revision).optional()}
const crop=z.object({x:z.number(),y:z.number(),width:z.number(),height:z.number()})
const proofMeta=z.object({
  layerId:z.string().optional(),
  angle:z.enum(['front','left']).optional(),cameraKey:z.string().max(1024).optional(),
  roi:crop.optional(),referenceRoi:crop.optional(),routine:z.string().optional(),
  backend:z.string().optional(),times:z.array(z.number()).optional()
})
const apparel=z.object({
  ...brief,maker:name.optional(),layerIds:brief.layerIds.optional(),features:brief.features.optional(),
  motion:z.boolean().optional(),legacyClothing:z.boolean().optional(),since:revision,verdict,draft:z.boolean().optional(),exceptions:z.array(z.string()).optional(),
  proofs:z.array(z.object({kind:z.enum(['detail','light','motion-front','motion-left']),feature:name.optional(),
    imageId,stale:z.boolean().optional(),meta:proofMeta.optional()})),
  reviews:z.array(z.object({...review,revision})),
  defects:z.array(z.object({revision,verdict,notes:text,closedAt:revision.optional()})),
  decisions:z.array(z.object({revision,decision:z.enum(['approved','rejected','draft']),exceptions:z.array(z.string()).optional()}))
})
const fraction=z.number().min(0).max(1)
const frame=z.tuple([fraction,fraction,fraction]).refine(([,top,chin])=>chin-top>=.2,'Check crown and chin height')
const pair=z.tuple([frame,frame])
const headFrame=z.strictObject({front:pair,side:pair}).optional()
const headVerdict={role:z.enum(['critic','lead']),reviewer:name,verdict,notes:findings,preview:imageId,
  geometry:findings.optional(),portrait:findings.optional(),motion:findings.optional()}
const wait=z.strictObject({for:z.enum(['body','head','pieces','user','coordinator']),action:z.string().trim().min(1).max(500)})
const event=z.discriminatedUnion('type',[
  z.strictObject({
    type:z.literal('progress'),nodeId,summary:summary.optional(),agents:z.array(agent).max(32).optional(),
    wait:wait.optional(),status:z.enum(['working','review','error','done']).optional()
  }),
  z.strictObject({type:z.literal('reply'),nodeId,text,images:z.array(imageId).max(100).optional()}),
  z.strictObject({type:z.literal('output'),nodeId,slot:slot.refine(key=>key!=='fit-preview'),images:z.array(imageId).length(1)}),
  z.strictObject({type:z.literal('add'),title}),
  z.strictObject({type:z.literal('apparelBrief'),nodeId:apparelId,...brief}),
  z.strictObject({type:z.literal('apparelVerdict'),nodeId:apparelId,...review}),
  z.strictObject({type:z.literal('remove'),nodeId}),
  z.strictObject({type:z.literal('restart'),nodeId}),
  z.strictObject({
    type:z.literal('generate'),nodeId:z.enum(['ideation','previews']),
    job:z.enum(['master','body-front','body-back','dressed-front','dressed-back','face','hair']),
    prompt:text.optional(),imageIds:z.array(imageId).max(14).optional()
  }),
  z.strictObject({type:z.literal('scan'),nodeId:z.enum(['body','head'])}),
  z.strictObject({type:z.literal('fitPhotos'),nodeId:z.enum(['body','head']),
    editToken:z.uuid().optional(),expectedFile:copyFile.optional(),
    refitOnCopy:z.literal(true).optional().describe('Body only. Requires project files and editToken plus expectedFile from the latest body.fitInputs poll. Confirm this saved file is an authorized copy. Release artist pins and reset body pose offsets to T.')})
    .refine(e=>e.refitOnCopy?e.nodeId==='body'&&!!e.editToken&&!!e.expectedFile:!e.editToken&&!e.expectedFile,
      'Body refit requires the saved working copy expectedFile and current editToken from fitInputs'),
  z.strictObject({type:z.literal('fitPortrait'),nodeId:z.literal('head'),
    stage:z.enum(['skin','complexion','brows','eyes','lighting','lips','lip-shape']),imageId:imageId.optional()}),
  z.strictObject({type:z.literal('headVerdict'),nodeId:z.literal('head'),...headVerdict}),
  z.strictObject({type:z.literal('retainHead'),nodeId:z.literal('head'),reason:z.string().trim().min(1).max(500)}),
  z.strictObject({type:z.literal('fitHair'),nodeId:z.literal('hair')})
])

// Strip all browser-only details (storage handles, job objects, etc.) before
// crossing the bridge. Never include the image data in a poll response.
const node=z.object({
  id:nodeId,title,status:z.enum(['locked','ready','working','error','paused','review','approved','done']),
  summary,agents:z.array(agent),outputs:z.record(z.string(),imageId),
  wait:wait.optional(),schedule:z.object({
    group:z.enum(['blocked','ready','working','review','paused','inactive','complete','error']),
    blockers:z.array(z.string()),action:z.string(),bindingReady:z.boolean()
  }).optional(),
  activity:z.enum(['working','queued','inactive']).optional(),reportedAt:z.number().optional(),
  messages:z.array(z.object({
    id:z.string(),role:z.string(),text,images:z.array(imageId),time:z.number()
  })),
  decision:z.literal('rejected').optional(),legacyReview:z.boolean().optional(),
  referenceViews:z.strictObject({front:imageId,side:imageId}).optional(),
  apparel:apparel.optional(),
  bodySolve:z.object({views:z.array(imageId).length(3),revision,summary,applied:z.boolean()}).optional(),
  bodyPreviewRevision:revision.optional(),
  fitInputs:z.object({editToken:z.uuid().optional(),expectedFile:copyFile.optional(),pins:z.array(z.string()),offsets:z.array(z.string()),pose:z.string(),amount:z.number(),keepPose:z.boolean()}).optional(),
  nextStep:z.object({label:z.string(),action:z.string()}).optional(),
  headFrame,headReviews:z.array(z.object(headVerdict)).optional(),
  accepted:z.object({revision,preview:imageId,exceptions:z.array(z.string())}).optional(),
  portraitStages:z.array(z.string()).optional(),
  surface:z.object({orbit:orbitSummary.optional(),detail:headDetail.optional(),decision:z.enum(['preview','applied','retained']),reason:summary.optional(),
    dense:z.strictObject({eligible:z.int(),matched:z.int(),moved:z.int(),protectedMoveMm:z.number(),jawSteps:z.int()}).optional(),
    samples:z.int(),alignmentRmsMm:z.number(),meanMm:z.number().optional(),p90Mm:z.number().optional(),
    addedPoints:z.int(),blinkSteps:z.int(),motionFlags:z.int(),safetyFlags:z.array(z.string())}).optional(),
  job:z.string().optional(),scanId:z.uuid().optional(),scanFile:z.string().refine(validAsset).optional()
})
const snapshot=z.object({
  id:z.uuid(),revision,started:z.boolean(),paused:z.boolean(),tripo:z.boolean(),allowGeneration:z.boolean(),allowHair:z.boolean(),
  nodes:z.record(nodeId,node),images:z.record(imageId,z.object({id:imageId,name:z.string(),mimeType}))
})

export const maxEncoded=16*1024*1024 // 12 MiB binary
const chunk=z.strictObject({
  mimeType,offset:z.int().min(0).max(maxEncoded),
  data:z.string().min(1).max(48*1024).regex(/^[a-zA-Z0-9+/]+={0,2}$/),final:z.boolean()
})
export const commands={
  humanoit_wizard_poll:{
    description:'Read New Human workflow, feedback and image IDs. During review keep polling with since (last revision) and waitMs:25000. After approval read head.nextStep. Start or recover the enabled 3D Head scan first. The tripo field shows if 3D scans are on. The user selects the provider. Read Body nextStep, fitInputs and bodySolve before resuming. A fit-preview captures the visible body without fitting it. Check each schedule before assigning work. Design together and wait for bindingReady before binding. Requires the wizard ID from Copy LLM instructions, control and capture. Read humanoit://wizard.',
    inputSchema:z.strictObject({...session,since:revision.optional(),waitMs:z.int().min(0).max(30000).optional()}),
    outputSchema:receipt.extend({state:snapshot.optional()}),readOnly:true
  },
  humanoit_wizard_image:{
    description:'Read one private image from the selected New Human workflow. Requires control and capture.',
    inputSchema:z.strictObject({...session,imageId}),
    outputSchema:z.strictObject({imageId,image:z.strictObject({mimeType,data:z.string().min(1).max(maxEncoded)})}),readOnly:true
  },
  humanoit_wizard_update:{
    description:'Write progress, chat, output slots or apparel changes, restart a branch, fitPhotos for body or a photo-only head, fitPortrait for a frontal skin, complexion, brows, eyes, lighting, lips (surface) or lip-shape (geometry from front contours only) pass, retainHead to decline a measured mesh fit with a reason, fitHair for opted-in local SAFE-Hair research, or request an authorized paid generation or scan. Only on an authorized working copy may Body release artist constraints with refitOnCopy:true and the latest fitInputs.editToken and expectedFile. The tenth preview triggers user review. Submit fitted parts with status review and agents:[] while visible. For Head publish triptych, eyes, lips and fit-preview. Require headVerdict critic then lead PASS with preview ID and geometry, portrait and motion findings. Rework visible misses. For garments and Clothing read humanoit://clothing. Name layers and features with apparelBrief, show fit-preview drafts immediately, capture detail for every garment layer and every feature including the weakest, test light and motion on sewn and surface-bound garments. Use apparelVerdict to record REWORK for visible misses and UNVERIFIED for missing proof. Require independent critic first, maker and lead PASS for the same version. Lead rechecks defects with correction and closes listing their revisions. Submit Clothing after every piece passes and the artist approves. Only the artist can accept a draft with exceptions. Use done only for Assembly. Remove returned workers. For a dependency send progress with agents:[] and wait:{for,action}. Read schedule.group and blockers before assigning workers. Draft independently until schedule.bindingReady. The editor captures the front and left beside their references. Only the artist approves. A rejected decision means revise from the latest feedback and request review again. Use the latest revision. Poll on conflict. Requires control and capture. Scan also requires project files.',
    inputSchema:z.strictObject({...edit,event}),outputSchema:receipt
  },
  humanoit_wizard_publish:{
    description:'For a fitting comparison use slot "fit-preview" and capture:{} on Body, Head, Hair, Clothing or an apparel child with referenceViews. The editor pairs the approved Preview assets with fresh front and left captures, keeping the node in progress. Identify each garment with apparelBrief before its first preview. For Head use face-front and face-side, never an original photo. Registration is automatic. Use measured headFrame only to correct portrait alignment. Unaligned drafts cannot establish a match. Publish the separate three-angle Head render as "triptych". Other slots accept capture (humanoit_capture settings) or an external image chunk (max 49152 base64 characters, offset starts at 0, continue at nextOffset until final). Requires control and capture.',
    inputSchema:z.strictObject({...edit,nodeId,slot,headFrame,capture:controls.humanoit_capture.inputSchema.optional(),chunk:chunk.optional()})
      .refine(args=>!args.headFrame||args.nodeId==='head'&&args.slot==='fit-preview','Use headFrame on Head fit-preview only.')
      .refine(args=>!!args.capture!==!!args.chunk,'Choose one capture or chunk.'),
    outputSchema:receipt.extend({nextOffset:z.int().positive().optional()})
  }
}
