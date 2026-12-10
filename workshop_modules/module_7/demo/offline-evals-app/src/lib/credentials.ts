// Credentials a user types in for one endpoint, for teams whose credentials
// must not be shared as a workspace secret. Held in this browser tab's memory
// only: never saved, never sent anywhere except as an environment variable to
// the user's own short-lived sandbox for that run, and gone on reload.
import type { Endpoint } from './types';

const held = new Map<string, string>();

export const needsUserCredential = (ep: Endpoint | null | undefined) =>
  Boolean(ep && ep.auth.source === 'user' && ep.auth.type !== 'none');

export const getCredential = (endpointId: string) => held.get(endpointId) ?? '';

export function setCredential(endpointId: string, value: string) {
  if (value) held.set(endpointId, value);
  else held.delete(endpointId);
}
