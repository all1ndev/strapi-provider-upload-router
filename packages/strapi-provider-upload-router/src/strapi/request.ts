import type { Core } from '@strapi/types';

import { isRecord } from '../guards.ts';
import { currentStrapi } from './runtime.ts';
import type { EntryOf } from './schema.ts';

/** Who uploaded a file, read from the HTTP request that triggered the upload. */
export type Uploader = {
  /** The API that handled the upload: the admin panel's, or the Content API (`/api/upload`). */
  readonly api: 'admin' | 'content-api';
  /**
   * The auth strategy that authenticated the request, as Strapi names it: `'admin'` (admin panel
   * login), `'admin-token'` (admin API tokens), `'users-permissions'` (end users and the Public
   * role), `'content-api-token'` (API tokens), or a custom strategy's name. `undefined` for routes
   * without authentication.
   */
  readonly strategy: string | undefined;
  /**
   * The signed-in user, when there is one: an admin user (with `roles`) or a Users & Permissions
   * user (with `role`). Content API tokens and the Public role have none.
   */
  readonly user: Readonly<Record<string, unknown>> | undefined;
};

/**
 * An admin panel user: the entry type the app's generated types give `admin::user` (with `roles`,
 * which Strapi loads for the request), or `Readonly<Record<string, unknown>>` without them.
 */
export type AdminUser = EntryOf<'admin::user'>;

/**
 * A Users & Permissions user: the entry type the app's generated types give
 * `plugin::users-permissions.user` (with `role`, which Strapi loads for the request), or
 * `Readonly<Record<string, unknown>>` without them.
 */
export type UsersPermissionsUser = EntryOf<'plugin::users-permissions.user'>;

/** An upload by a signed-in admin panel user (or an admin API token's user): see `isAdminUploader()`. */
export type AdminUploader = {
  readonly api: Uploader['api'];
  readonly strategy: 'admin' | 'admin-token';
  readonly user: AdminUser;
};

/** An upload by a signed-in Users & Permissions user: see `isUsersPermissionsUploader()`. */
export type UsersPermissionsUploader = {
  readonly api: Uploader['api'];
  readonly strategy: 'users-permissions';
  readonly user: UsersPermissionsUser;
};

/** The uploader of the request in progress, or undefined outside an admin/Content API request. */
export function uploaderOf(strapi: Core.Strapi): Uploader | undefined {
  const request: unknown = strapi.requestContext.get();
  if (!isRecord(request) || !isRecord(request['state'])) return undefined;
  const state = request['state'];
  const route = state['route'];
  const info = isRecord(route) ? route['info'] : undefined;
  const api = isRecord(info) ? info['type'] : undefined;
  if (api !== 'admin' && api !== 'content-api') return undefined;
  const auth = state['auth'];
  const strategy =
    isRecord(auth) && isRecord(auth['strategy']) ? auth['strategy']['name'] : undefined;
  const user = state['user'];
  return Object.freeze({
    api,
    strategy: typeof strategy === 'string' ? strategy : undefined,
    user: isRecord(user) ? user : undefined,
  });
}

/** Whether the request in progress came through the Content API (`/api/upload`, `/api/...`). */
export function inContentApiRequest(): boolean {
  const strapi = currentStrapi();
  if (strapi === undefined) return false;
  try {
    return uploaderOf(strapi)?.api === 'content-api';
  } catch {
    return false;
  }
}
