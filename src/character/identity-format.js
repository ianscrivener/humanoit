// The fitted editor also writes .body and .face records, including the
// result of fitting a new scan. Only a DNA attachment needs its schema.
export function dnaAttachment(slot,source){
  if(!source||source.format==='creator-'+slot)return false
  return slot!=='face'||source.format!=='humanoit-face-fit'
}
