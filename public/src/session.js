// In-memory state shared between screens for the current visit.
// `pending` is the item the user just identified and is about to drop in a bin.
export const session = {
  /** @type {null | {itemId:string, hash:string|null, score:number, source:'camera'|'upload'|'manual', label:string, t:number}} */
  pending: null,
};
