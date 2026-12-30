import {exec} from 'node:child_process'
import {promisify} from 'node:util'

// Needs a shell: on Windows gcloud is a .cmd script, which execFile cannot start.
export async function gcloudToken(options={}){
  const {stdout}=await promisify(exec)('gcloud auth print-access-token',{...options,windowsHide:true})
    .catch(()=>{throw Error('Sign in to gcloud for the selected Gemini project.')})
  return stdout.trim()
}
