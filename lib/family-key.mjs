/** Chave da família no banco: sha256(código + SYNC_PEPPER). O código nunca é gravado em claro. */
import { createHash } from 'node:crypto';

export function familyKey(code) {
  return createHash('sha256').update(`${code}::${process.env.SYNC_PEPPER || ''}`).digest('hex');
}
