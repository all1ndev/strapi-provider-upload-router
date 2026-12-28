import type { Data, Schema, UID } from '@strapi/types';

/**
 * Whether the app's content types are known to TypeScript: `true` after `strapi
 * ts:generate-types` (which fills Strapi's `Public.ContentTypeSchemas`), `false` without it,
 * when `UID.ContentType` is only Strapi's generic templates (`'admin::…'`, `'api::….…'`).
 */
export type HasGeneratedTypes = `admin::${string}` extends UID.ContentType ? false : true;

/** Whether `TUid` is one of the app's generated content types. */
type IsGeneratedContentType<TUid extends string> = HasGeneratedTypes extends true
  ? TUid extends UID.ContentType
    ? true
    : false
  : false;

/**
 * The media fields of content type or component `TUid`, from the app's generated types: what
 * `forRelation()` and `uploadedFile({ related })` accept as `field`. Any string without generated
 * types, or for a uid the app doesn't have.
 *
 * @template TUid - A content type or component uid, such as `'api::invoice.invoice'`.
 */
export type MediaFieldOf<TUid extends string> = HasGeneratedTypes extends true
  ? TUid extends UID.Schema
    ? Schema.AttributeNamesByType<TUid, 'media'>
    : string
  : string;

/**
 * An entry of content type `TUid` as the app's generated types describe it, or
 * `Readonly<Record<string, unknown>>` without generated types (or when the app doesn't have that
 * content type, such as `plugin::users-permissions.user` without the plugin).
 */
export type EntryOf<TUid extends string> =
  IsGeneratedContentType<TUid> extends true
    ? Readonly<Data.ContentType<Extract<TUid, UID.ContentType>>>
    : Readonly<Record<string, unknown>>;

/**
 * `TValue` when it's a `string` only known at runtime, and `never` for a literal: the parameter
 * type of the overloads that accept a uid built at runtime, so a literal is checked by the strict
 * overload instead.
 */
export type RuntimeString<TValue extends string> = string extends TValue ? TValue : never;
