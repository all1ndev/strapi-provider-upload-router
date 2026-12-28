import type { UID } from '@strapi/types';
import { describe, expect, expectTypeOf, test } from 'vitest';

import {
  type AdminUser,
  byUploader,
  forRelation,
  isAdminUploader,
  isUsersPermissionsUploader,
  type MediaFieldOf,
  type Uploader,
  uploadedFile,
  type UploadedFileRelation,
  type UsersPermissionsUser,
} from '../../src/index.ts';
import { asPlainString } from '../helpers.ts';

// These tests type-check against ./contentTypes.d.ts, as in an app that ran
// `strapi ts:generate-types`. ../types.test.ts covers the same helpers without generated types.

describe('with the app’s generated types (checked by tsc -b)', () => {
  test('forRelation() takes the app’s content types and components, and only their media fields', () => {
    expectTypeOf(forRelation).toBeCallableWith('api::invoice.invoice');
    expectTypeOf(forRelation).toBeCallableWith('api::invoice.invoice', 'pdf');
    expectTypeOf(forRelation).toBeCallableWith('api::invoice.invoice', 'attachments');
    expectTypeOf(forRelation).toBeCallableWith('shared.seo', 'metaImage');
    expectTypeOf<MediaFieldOf<'api::invoice.invoice'>>().toEqualTypeOf<'attachments' | 'pdf'>();
    expectTypeOf<MediaFieldOf<'shared.seo'>>().toEqualTypeOf<'metaImage'>();
  });

  test('a uid the app doesn’t have, or a field that isn’t a media field, fails type-checking', () => {
    expectTypeOf<'api::nope.nope'>().not.toExtend<Parameters<typeof forRelation>[0]>();
    // A typo, and a field that isn't a media field.
    expectTypeOf<'attachmnets'>().not.toExtend<MediaFieldOf<'api::invoice.invoice'>>();
    expectTypeOf<'number'>().not.toExtend<MediaFieldOf<'api::invoice.invoice'>>();
    expectTypeOf<{ uid: 'api::nope.nope' }>().not.toExtend<UploadedFileRelation>();
    // metaImage is the component's field, not the invoice's.
    expectTypeOf<{
      uid: 'api::invoice.invoice';
      field: 'metaImage';
    }>().not.toExtend<UploadedFileRelation>();
  });

  test('a uid typed string fails type-checking until it is cast to the app’s uids', () => {
    expectTypeOf<string>().not.toExtend<Parameters<typeof forRelation>[0]>();
    expectTypeOf<{ uid: string }>().not.toExtend<UploadedFileRelation>();
    const uid = asPlainString('api::invoice.invoice') as UID.ContentType;
    expectTypeOf(forRelation).toBeCallableWith(uid);
    expectTypeOf(uploadedFile).toBeCallableWith({ name: 'a.pdf', related: [{ uid }] });
  });

  test('uploadedFile({ related }) pairs each uid with its own media fields', () => {
    expectTypeOf(uploadedFile).toBeCallableWith({
      name: 'a.pdf',
      related: [
        { uid: 'api::invoice.invoice', field: 'pdf' },
        { uid: 'shared.seo', id: 2, field: 'metaImage' },
      ],
    });
    expectTypeOf<
      Extract<UploadedFileRelation, { uid: 'api::invoice.invoice' }>['field']
    >().toEqualTypeOf<'attachments' | 'pdf' | undefined>();
  });

  test('the uploader guards narrow user to the generated user types', () => {
    expectTypeOf<AdminUser['email']>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<UsersPermissionsUser['confirmed']>().toEqualTypeOf<boolean | null | undefined>();

    const test = byUploader((uploader) => {
      if (isAdminUploader(uploader)) {
        expectTypeOf(uploader.strategy).toEqualTypeOf<'admin' | 'admin-token'>();
        return uploader.user.roles?.some((role) => role.code === 'strapi-editor') === true;
      }
      if (isUsersPermissionsUploader(uploader)) {
        expectTypeOf(uploader.strategy).toEqualTypeOf<'users-permissions'>();
        return uploader.user.role?.type === 'authenticated';
      }
      return false;
    });
    expect(test).toBeTypeOf('function');

    const editor: Uploader = {
      api: 'admin',
      strategy: 'admin',
      user: { roles: [{ code: 'strapi-editor' }] },
    };
    expect(isAdminUploader(editor)).toBe(true);
  });
});
