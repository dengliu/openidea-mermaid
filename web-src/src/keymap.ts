/** In a plugin iframe the document owns its own keyboard focus directly. */
export function registerKeyClaim(_handler: (event: KeyboardEvent) => boolean): () => void {
  return () => {};
}
