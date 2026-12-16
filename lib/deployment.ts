// lib/deployment.ts
//
// Which container is this deployment's own: the one CONTAINER_ID names, or
// with it unset, the primary container (the first ever created), or with no
// primary, the only active one. It decides:
//   - the admin (lib/admin-gate.ts);
//   - the container the first Clerk sign-in claims (lib/owners.ts);
//   - the balance ingest's container (lib/data-ctx.ts deploymentCtx);
//   - who may sign in while CLERK_ALLOWED_USER_IDS is unset: the deployment's
//     owners, beside the stored list (lib/auth-mode.ts, through
//     lib/flag-read.ts);
//   - the container scripts/move-data.ts works on;
//   - with the shared password, the container everything is in: every data
//     request's (lib/data-ctx.ts dataCtx), and its sessions, API tokens and
//     notices (lib/sessions.ts, lib/api-tokens.ts, lib/notice-recipients.ts).
//
// When there is no such container, the answer says why instead of guessing:
// another active container is someone else's data and never stands in for it.
//
// Each instance reuses what it read for DEPLOYMENT_REUSE_MS, and the proxy and
// route handlers keep separate copies, so a change to the registry or to
// CONTAINER_ID takes effect everywhere within a few seconds. A new
// CONTAINER_ID is never answered from what was read under the old one.

import { CONTAINER_ENV, isContainerId, listContainers, type ContainerId, type ContainerRecord } from './containers';

/** How long an instance reuses the deployment it read, in ms. */
export const DEPLOYMENT_REUSE_MS = 5 * 1000;

/** Which container this deployment's data is. */
export type Deployment =
  | { kind: 'container'; container: ContainerId }
  | { kind: 'none' } // no container anywhere and no CONTAINER_ID: a fresh setup
  | { kind: 'unusable'; reason: string }; // misconfigured, restoring, several

let _deployment: { env: string; value: Deployment; at: number } | null = null;

/** For tests. */
export function forgetDeployment(): void {
  _deployment = null;
}

const recent = (at: number, now: number) => now - at >= 0 && now - at < DEPLOYMENT_REUSE_MS;

/** Which container is this deployment's (see the header). */
export async function deploymentContainer(now: number = Date.now()): Promise<Deployment> {
  const env = process.env[CONTAINER_ENV] ?? '';
  if (_deployment && _deployment.env === env && recent(_deployment.at, now)) return _deployment.value;
  const value = pickDeployment(await listContainers(), env);
  _deployment = { env, value, at: now };
  return value;
}

/** The rule deploymentContainer applies, over a registry already read. */
export function pickDeployment(all: (ContainerRecord & { id: ContainerId })[], env: string): Deployment {
  const active = all.filter((c) => c.status === 'active');
  if (env) {
    const named = all.find((c) => c.id === env);
    if (!isContainerId(env)) return { kind: 'unusable', reason: `${CONTAINER_ENV} is not a container id.` };
    if (!named) return { kind: 'unusable', reason: `${CONTAINER_ENV} names a container that is not in the registry.` };
    if (named.status !== 'active') return { kind: 'unusable', reason: `${CONTAINER_ENV} names a container that is ${named.status}.` };
    return { kind: 'container', container: named.id };
  }
  // With several containers (one per account, lib/owners.ts), the primary
  // one: the first ever created, marked at creation and never moved, so this
  // is a rule, not a guess. It must be active; another active container is
  // someone else's data and never stands in for it.
  const primaries = all.filter((c) => c.primary);
  if (primaries.length > 1) return { kind: 'unusable', reason: 'More than one container is marked primary.' };
  if (primaries.length === 1) {
    const p = primaries[0];
    return p.status === 'active' ? { kind: 'container', container: p.id } : { kind: 'unusable', reason: `The primary container is ${p.status}.` };
  }
  if (active.length === 1) return { kind: 'container', container: active[0].id };
  if (all.length === 0) return { kind: 'none' };
  return { kind: 'unusable', reason: active.length === 0 ? 'No container is active.' : 'More than one container is active.' };
}
