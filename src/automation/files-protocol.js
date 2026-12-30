import {z} from 'zod'
import {boneNameIds} from '../rig/bone-names.js'
import {valid,validAsset,extensions} from '../platform/project-file.js'

// All names are single path components in the editor's Projects folder.
const project=z.string().max(255).refine(valid)
const basename=z.string().min(1).max(80).refine(name=>name.trim()===name&&
  !extensions.test(name)&&!name.toLowerCase().endsWith('.glb')&&valid(name+'.humanoit'))
const fileResult=z.strictObject({file:project})
const preset=z.enum(['rigged','animation','game'])
const hair=z.enum(['strands','shell','none']).optional(),cards=z.enum(['omit','solid']).optional()
const textureSize=z.literal([512,1024,2048,4096])
export const commands={
  humanoit_import_beard_fit:{
    description:'Preview a local photo fit from an authorized Projects .humanoit copy of this character. Read humanoit://beard. Check perRootDensity for fitted beard and mustache sites. Supply expected from list_face_groom. Repeat with the returned confirm token to replace beard and mustache in one undo step. Groom only. Face occlusion stays on its original project. To keep a baked shadow open the reviewed trial with humanoit_open_project. No save. Requires control and project files.',
    inputSchema:z.strictObject({source:z.string().max(255).refine(file=>valid(file)&&file.endsWith('.humanoit')),
      expected:z.uuidv4(),confirm:z.uuidv4().optional()}),
    outputSchema:z.strictObject({applied:z.boolean(),revision:z.uuidv4(),confirm:z.uuidv4().optional(),centerFill:z.number().min(0).max(100),
      perRootDensity:z.boolean(),sourceHasFaceOcclusion:z.boolean(),targetHasFaceOcclusion:z.boolean(),
      replaced:z.int().nonnegative(),incoming:z.int().nonnegative(),retained:z.int().nonnegative(),enablesFidelity:z.boolean()})
  },
  humanoit_list_projects:{
    description:'List project filenames in the authorized Projects folder, 100 at a time. Requires project access.',
    inputSchema:z.strictObject({offset:z.int().nonnegative().optional()}),
    outputSchema:z.strictObject({files:z.array(project).max(100),nextOffset:z.int().nonnegative().nullable(),current:project.nullable()}),
    readOnly:true
  },
  humanoit_open_project:{
    description:'Open a project or switch to its existing tab by filename including extension, in the authorized Projects folder. Leaves other tabs open.',
    inputSchema:z.strictObject({name:project}),outputSchema:fileResult
  },
  humanoit_save_project:{
    description:'Save the active .humanoit project in place, or supply a new name without extension for Save As. Set expectedFile to the exact current filename to guard against a project switch. Requires project access. Existing copies are never replaced by Save As. Optional modes require expectedFile. autosave queues an in-place write after browser recovery, flush saves in place immediately before review, waiting or reload. Neither accepts name. checkpoint requires a new name and writes a copy without switching or saving the active project.',
    inputSchema:z.strictObject({name:basename.optional(),expectedFile:project.optional(),
      mode:z.enum(['autosave','flush','checkpoint']).optional()}).refine(({mode,name,expectedFile})=>
        !mode||!!expectedFile?.endsWith('.humanoit')&&(mode==='checkpoint')===!!name),
    outputSchema:fileResult.extend({status:z.enum(['queued','saved']).optional()})
  },
  humanoit_export:{
    description:'Export a new GLB to the authorized Projects folder. Supply a name without extension. Animation requires a built rig. Review any terms in the editor. Uses current editor texture size and game bone names unless specified. boneNames applies to the game preset: mixamo writes mixamorig:Hips, plain writes mixamorigHips, godot and ue5 use those engines\' humanoid names. textures none writes the mesh, rig and shape keys with plain materials and no images. For game only, cards controls brow and lash geometry (omit or solid) and hair controls head hair (strands, shell or none). Leave both unset for the standard export. The shell follows the head joint.',
    inputSchema:z.strictObject({preset,name:basename.optional(),textureSize:textureSize.optional(),
      textures:z.enum(['embedded','none']).optional(),hair,cards,
      boneNames:z.enum(boneNameIds).optional()}).refine(({preset,boneNames})=>!boneNames||preset==='game',
      'boneNames requires the game preset.').refine(({textures,textureSize})=>textures!=='none'||!textureSize,
      'textureSize requires embedded textures.').refine(({preset,hair,cards})=>preset==='game'||!hair&&!cards,
      'hair and cards require the game preset.'),
    outputSchema:z.strictObject({file:z.string().refine(validAsset),bytes:z.int().positive(),preset,
      textureSize:textureSize.optional(),textures:z.literal('none').optional(),hair,cards})
  }
}
