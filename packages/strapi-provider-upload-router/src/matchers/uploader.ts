import { checkNoArguments, routerError } from '../errors.ts';
import { describeArgument, isRecord } from '../guards.ts';
import { failOnReplay } from '../replay.ts';
import {
  type AdminUploader,
  type Uploader,
  uploaderOf,
  type UsersPermissionsUploader,
} from '../strapi/request.ts';
import { checkResult } from '../test-result.ts';
import type { RouterFile, RouteTest } from '../types.ts';

/**
 * Matches files uploaded through the admin panel (the Media Library, or the Content Manager's
 * media fields). Uploads outside an HTTP request (`strapi import`/`transfer`, scripts, cron jobs)
 * match neither `fromAdmin()` nor `fromContentApi()`; they match `fromServer()`.
 */
export function fromAdmin(...args: readonly never[]): RouteTest {
  checkNoArguments('fromAdmin', args);
  return (_file, context) => {
    failOnReplay(context, 'fromAdmin()');
    return uploaderOf(context.strapi)?.api === 'admin';
  };
}

/**
 * Matches files uploaded through the Content API (`POST /api/upload`): your frontend's users, API
 * tokens, or the Public role. Uploads outside an HTTP request match neither this nor
 * `fromAdmin()`; they match `fromServer()`.
 */
export function fromContentApi(...args: readonly never[]): RouteTest {
  checkNoArguments('fromContentApi', args);
  return (_file, context) => {
    failOnReplay(context, 'fromContentApi()');
    return uploaderOf(context.strapi)?.api === 'content-api';
  };
}

/**
 * Matches files uploaded outside an admin panel or Content API request: `bootstrap()`, seed
 * scripts, cron jobs, plugins uploading on their own, `strapi import` and `strapi transfer`.
 * Exactly the uploads that match neither `fromAdmin()` nor `fromContentApi()`, so one of the
 * three always matches.
 *
 * @example and(or(fromAdmin(), fromServer()), inFolder('/public/**'))
 */
export function fromServer(...args: readonly never[]): RouteTest {
  checkNoArguments('fromServer', args);
  return (_file, context) => {
    failOnReplay(context, 'fromServer()');
    return uploaderOf(context.strapi) === undefined;
  };
}

/** The admin roles Strapi creates, by code and by name. Custom roles are matched by name. */
export type AdminRoleName =
  'strapi-super-admin' | 'strapi-editor' | 'strapi-author' | 'Super Admin' | 'Editor' | 'Author';

/**
 * The Users & Permissions role a signed-in user has unless given another, by type and by name.
 * The Public role isn't here: its uploads have no signed-in user, so `byRole()` never matches them.
 */
export type UsersPermissionsRoleName = 'authenticated' | 'Authenticated';

/** The roles `byRole()` matches, per kind of user. */
export type ByRoleOptions = {
  /**
   * Admin panel users' roles, by code (`'strapi-super-admin'`, `'strapi-editor'`,
   * `'strapi-author'`) or name (`'Editor'`). Only uploads signed in through the admin panel match.
   * The editor suggests Strapi's own roles; any custom role name is accepted.
   */
  readonly admin?: readonly (AdminRoleName | (string & {}))[];
  /**
   * Users & Permissions roles, by type (`'authenticated'`) or name. Only uploads by a signed-in
   * Users & Permissions user match. The editor suggests the Authenticated role; any custom role
   * name is accepted.
   */
  readonly usersPermissions?: readonly (UsersPermissionsRoleName | (string & {}))[];
};

/** A role's identifiers: `fields` of each role object, as strings. */
function roleIds(roles: readonly unknown[], fields: readonly string[]): string[] {
  return roles.flatMap((role: unknown) =>
    isRecord(role)
      ? fields
          .map((field) => role[field])
          .filter((value): value is string => typeof value === 'string')
      : [],
  );
}

function readRoleList(key: keyof ByRoleOptions, value: unknown): ReadonlySet<string> {
  if (value === undefined) return new Set();
  const invalid = (): Error =>
    routerError(`byRole(): "${key}" must be an array of role names such as ['Editor'].`);
  if (!Array.isArray(value)) throw invalid();
  const roles = new Set<string>();
  for (const role of value) {
    if (typeof role !== 'string' || role.trim() === '') throw invalid();
    roles.add(role);
  }
  return roles;
}

/**
 * Matches files uploaded by a signed-in user with one of these roles. Admin roles and Users &
 * Permissions roles are listed apart, so a Users & Permissions role can never pass for an admin
 * role of the same name. Uploads without a signed-in user (API tokens, the Public role, no
 * request) don't match.
 *
 * @example byRole({ admin: ['strapi-editor'], usersPermissions: ['authenticated'] })
 */
export function byRole(roles: ByRoleOptions): RouteTest {
  if (!isRecord(roles) || Array.isArray(roles)) {
    throw routerError(
      `byRole(): pass { admin: [...], usersPermissions: [...] }, such as byRole({ admin: ['strapi-editor'] }); got ${describeArgument(roles)}.`,
    );
  }
  const unknown = Object.keys(roles).find((key) => key !== 'admin' && key !== 'usersPermissions');
  if (unknown !== undefined) {
    throw routerError(`byRole(): unknown key "${unknown}"; expected admin, usersPermissions.`);
  }
  const admin = readRoleList('admin', roles.admin);
  const usersPermissions = readRoleList('usersPermissions', roles.usersPermissions);
  if (admin.size === 0 && usersPermissions.size === 0) {
    throw routerError('byRole() needs at least one role.');
  }
  return (_file, context) => {
    failOnReplay(context, 'byRole()');
    const uploader = uploaderOf(context.strapi);
    const user = uploader?.user;
    if (user === undefined) return false;
    if (uploader?.strategy === 'admin') {
      const userRoles: unknown = user['roles'];
      return roleIds(Array.isArray(userRoles) ? userRoles : [], ['code', 'name']).some((role) =>
        admin.has(role),
      );
    }
    if (uploader?.strategy === 'users-permissions') {
      return roleIds([user['role']], ['type', 'name']).some((role) => usersPermissions.has(role));
    }
    return false;
  };
}

/**
 * Matches when `test` returns `true` for the file's uploader (see `Uploader`): the API, the auth
 * strategy and the signed-in user. Not called for uploads outside an admin or Content API request,
 * which don't match.
 *
 * @example byUploader(({ strategy }) => strategy === 'content-api-token')
 */
export function byUploader(
  test: (uploader: Uploader, file: Readonly<RouterFile>) => boolean | Promise<boolean>,
): RouteTest {
  if (typeof test !== 'function') {
    throw routerError('byUploader() needs a function (uploader, file) => boolean.');
  }
  return async (file, context) => {
    failOnReplay(context, 'byUploader()');
    const uploader = uploaderOf(context.strapi);
    return (
      uploader !== undefined && checkResult(await test(uploader, file), "byUploader()'s function")
    );
  };
}

/**
 * Whether the upload is by a signed-in admin panel user (`strategy` `'admin'` or
 * `'admin-token'`). Narrows `user` to the app's generated `admin::user` type, for `byUploader()`.
 *
 * @example byUploader((uploader) => isAdminUploader(uploader) && uploader.user.email?.endsWith('@example.com') === true)
 */
export function isAdminUploader(uploader: Uploader): uploader is AdminUploader {
  return (
    isRecord(uploader) &&
    (uploader.strategy === 'admin' || uploader.strategy === 'admin-token') &&
    isRecord(uploader.user)
  );
}

/**
 * Whether the upload is by a signed-in Users & Permissions user (not the Public role). Narrows
 * `user` to the app's generated `plugin::users-permissions.user` type, for `byUploader()`.
 *
 * @example byUploader((uploader) => isUsersPermissionsUploader(uploader) && uploader.user.confirmed === true)
 */
export function isUsersPermissionsUploader(
  uploader: Uploader,
): uploader is UsersPermissionsUploader {
  return isRecord(uploader) && uploader.strategy === 'users-permissions' && isRecord(uploader.user);
}
