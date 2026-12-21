// Do not send module URLs, query strings or local exception details over MCP.
export function moduleFailure(error){
  if(/failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|unable to preload css|loading chunk .* failed/i.test(error?.message))
    return 'Editor module unavailable. Check your connection, save your work and reload the editor. Check job history before resubmitting paid work.'
}

export function jobFailure(error,editing){
  const module=moduleFailure(error)
  if(module)return module
  if(error instanceof TypeError)return editing?
    'Local fit failed (TypeError). Inspect the current character and reference inputs before retrying.':
    'Request failed. Check provider history before retrying.'
  return error?.message?.slice(0,500)||'Wizard job failed.'
}
