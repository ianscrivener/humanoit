import {z} from 'zod'
import {valid,validAsset,extensions} from '../platform/project-file.js'

// All names are single path components in the editor's Projects folder.
const project=z.string().max(255).refine(valid)
const basename=z.string().min(1).max(80).refine(name=>name.trim()===name&&
  !extensions.test(name)&&!name.toLowerCase().endsWith('.glb')&&valid(name+'.humanoit'))
const fileResult=z.strictObject({file:project})
const preset=z.enum(['rigged','animation','game'])
const textureSize=z.literal([512,1024,2048,4096])
export const commands={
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
    description:'Export a new GLB to the authorized Projects folder. Supply a name without extension. Animation requires a built rig. Review any terms in the editor. Uses current editor texture size unless specified.',
    inputSchema:z.strictObject({preset,name:basename.optional(),textureSize:textureSize.optional()}),
    outputSchema:z.strictObject({file:z.string().refine(validAsset),bytes:z.int().positive(),preset,textureSize})
  }
}
