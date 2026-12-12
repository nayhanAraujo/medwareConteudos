export function isStudioPositionCommand(text: string) {
  return /^studio[, ]+aplicar posi[cç][oõ]es[.!?]?$/i.test(text?.trim())
}
