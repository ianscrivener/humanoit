export function characterProblem(body,engine){
  if(!body)return {status:'requires-package',reason:'Install the character package in Settings → Integrations → Packages.'}
  if(engine!=null&&body.engine!==engine)return {status:'incompatible',reason:'The loaded character does not match this project.'}
}
