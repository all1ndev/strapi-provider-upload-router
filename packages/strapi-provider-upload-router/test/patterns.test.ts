import type { Core } from '@strapi/types';
import { BrandError, DottedExtension } from '@branded-types/guards';
import { describe, expect, expectTypeOf, test } from 'vitest';

import {
  byExt,
  byMime,
  byRole,
  type ByRoleOptions,
  type CheckExtension,
  type CheckFolderPath,
  type CheckFolderPattern,
  type CheckMimePattern,
  ensureFolder,
  Extension,
  FolderPath,
  FolderPattern,
  type GuardArgument,
  inFolder,
  MimePattern,
} from '../src/index.ts';

import { asPlainString, pretend } from './helpers.ts';

/** The message a check throws, without the "Upload router: " prefix. */
function thrown(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message.replace(/^Upload router: /, '');
  }
  throw new Error('did not throw');
}

/** Checks that the runtime check throws `expected` for `value`. */
function rejects(check: (value: string) => unknown, value: string, expected: string): void {
  expect(thrown(() => check(value))).toBe(expected);
}

/**
 * Invalid values and their messages, type-checked against each check's type error: a message
 * type-checks only when it is the type error, so the cases pin the type and runtime messages
 * together.
 */
type Cases<T, TCheck extends Record<keyof T, string>> = T & TCheck;
type FolderPatternCases<T> = { readonly [P in keyof T]: CheckFolderPattern<P> };
type FolderPathCases<T> = { readonly [P in keyof T]: CheckFolderPath<P> };
type MimeCases<T> = { readonly [P in keyof T]: CheckMimePattern<P> };
type ExtensionCases<T> = { readonly [P in keyof T]: CheckExtension<P> };
const folderPatternCases = <const T extends Record<string, string>>(
  cases: Cases<T, FolderPatternCases<T>>,
): T => cases;
const folderPathCases = <const T extends Record<string, string>>(
  cases: Cases<T, FolderPathCases<T>>,
): T => cases;
const mimeCases = <const T extends Record<string, string>>(cases: Cases<T, MimeCases<T>>): T =>
  cases;
const guardCases = <
  TName extends 'MimePattern' | 'Extension' | 'FolderPattern' | 'FolderPath',
  const T extends Record<string, string>,
>(
  _name: TName,
  cases: T & { readonly [P in keyof T]: GuardArgument<TName, never, P> },
): T => cases;
const extensionCases = <const T extends Record<string, string>>(
  cases: Cases<T, ExtensionCases<T>>,
): T => cases;

describe('inFolder() patterns', () => {
  const folder = (pattern: string) => inFolder(pretend<FolderPattern>(pattern));

  test('valid literals type-check, as do checked strings and template literal types', () => {
    expectTypeOf(() => inFolder('/private')).returns.not.toBeNever();
    expectTypeOf(() => inFolder('/private/*')).returns.not.toBeNever();
    expectTypeOf(() => inFolder('/private/reports/**')).returns.not.toBeNever();
    expectTypeOf(() => inFolder(FolderPattern('/private'))).returns.not.toBeNever();
    expectTypeOf(() => inFolder(FolderPattern(asPlainString('/private')))).returns.not.toBeNever();
    expectTypeOf(() => inFolder(FolderPath(asPlainString('/private')))).returns.not.toBeNever();
    const id = asPlainString('7');
    expectTypeOf(() => inFolder(`/users/${id}/**`)).returns.not.toBeNever();
  });

  test('each invalid literal is a type error with the runtime message', () => {
    const cases = folderPatternCases({
      private: `inFolder("private"): start the path with "/" (the top of the Media Library): inFolder('/private').`,
      '/private/': `inFolder("/private/"): remove the trailing "/": inFolder('/private').`,
      '/private//': `inFolder("/private//"): remove the trailing "/": inFolder('/private').`,
      '/': `inFolder("/"): name a folder, such as '/private/**'. The root of the Media Library can't be routed by folder.`,
      '/**': `inFolder("/**"): name a folder, such as '/private/**'. The root of the Media Library can't be routed by folder.`,
      '/docs//private': `inFolder("/docs//private"): empty folder name between slashes ("//").`,
      '/private/*/reports': `inFolder("/private/*/reports"): "*" and "**" are only allowed as the last segment: inFolder('/private/reports/*') for the folders directly inside, inFolder('/private/reports/**') for the folder and everything below.`,
      '/priv*': `inFolder("/priv*"): "*" and "**" are only allowed as the last segment: inFolder('/private/*') for the folders directly inside, inFolder('/private/**') for the folder and everything below.`,
      '/ private/**': `inFolder("/ private/**"): folder " private" starts or ends with a space, which Strapi doesn't allow in folder names.`,
    });
    expectTypeOf<CheckFolderPattern<'private'>>().toEqualTypeOf<(typeof cases)['private']>();
    expectTypeOf<CheckFolderPattern<'/priv*'>>().toEqualTypeOf<(typeof cases)['/priv*']>();
    for (const [pattern, message] of Object.entries(cases)) {
      rejects(folder, pattern, message);
    }
  });

  test('a plain string is a type error that names the guard', () => {
    expectTypeOf<
      CheckFolderPattern<string>
    >().toEqualTypeOf<'inFolder(): a string built at runtime has to be checked first, with FolderPattern(value).'>();
    expectTypeOf<string>().not.toExtend<Parameters<typeof inFolder<string>>[0]>();
  });
});

describe('ensureFolder() paths', () => {
  const strapi = pretend<Core.Strapi>({});
  const ensure = (path: string) => ensureFolder(strapi, pretend<FolderPath>(path));
  const rejectsAsync = async (path: string, expected: string): Promise<void> => {
    await expect(ensure(path)).rejects.toThrow(`Upload router: ${expected}`);
  };

  test('takes paths without wildcards, and checked strings', () => {
    expectTypeOf(() => ensureFolder(strapi, '/private/reports')).returns.not.toBeNever();
    expectTypeOf(() =>
      ensureFolder(strapi, FolderPath(asPlainString('/private'))),
    ).returns.not.toBeNever();
    expectTypeOf<CheckFolderPath<FolderPattern>>().not.toExtend<FolderPattern>();
  });

  test('each invalid literal is a type error with the runtime message', async () => {
    const cases = folderPathCases({
      '/': `ensureFolder("/"): name a folder, such as '/private'. The root of the Media Library always exists.`,
      private: `ensureFolder("private"): start the path with "/" (the top of the Media Library): ensureFolder(strapi, '/private').`,
      '/private/': `ensureFolder("/private/"): remove the trailing "/": ensureFolder(strapi, '/private').`,
      '/a//b': `ensureFolder("/a//b"): empty folder name between slashes ("//").`,
      '/private/**': `ensureFolder("/private/**"): name the folder itself, without "*" or "**": those are inFolder() wildcards, and inFolder() can't target a folder whose name contains "*".`,
      '/private/ reports': `ensureFolder("/private/ reports"): folder " reports" starts or ends with a space, which Strapi doesn't allow in folder names.`,
    });
    for (const [path, message] of Object.entries(cases)) await rejectsAsync(path, message);
  });

  test('a plain string is a type error that names the guard', () => {
    expectTypeOf<
      CheckFolderPath<string>
    >().toEqualTypeOf<'ensureFolder(): a string built at runtime has to be checked first, with FolderPath(value).'>();
  });
});

describe('byMime() and byExt() patterns', () => {
  test('valid literals and checked strings type-check', () => {
    expectTypeOf(() =>
      byMime('image/*', 'application/pdf', ' Text/Plain '),
    ).returns.not.toBeNever();
    expectTypeOf(() => byMime(MimePattern(asPlainString('image/png')))).returns.not.toBeNever();
    expectTypeOf(() => byExt('pdf', '.DOCX', ' png ')).returns.not.toBeNever();
    expectTypeOf(() => byExt(Extension(asPlainString('pdf')))).returns.not.toBeNever();
  });

  test('each invalid literal is a type error with the runtime message', () => {
    const mimes = mimeCases({
      pdf: `byMime(): "pdf" is not a MIME type such as 'application/pdf' or 'image/*'.`,
      '/pdf': `byMime(): "/pdf" is not a MIME type such as 'application/pdf' or 'image/*'.`,
      'image/': `byMime(): "image/" is not a MIME type such as 'application/pdf' or 'image/*'.`,
      '*/*/x': `byMime(): "*/*/x" is not a MIME type such as 'application/pdf' or 'image/*'.`,
      'text /plain': `byMime(): "text /plain" is not a MIME type such as 'application/pdf' or 'image/*'.`,
    });
    for (const [pattern, message] of Object.entries(mimes)) {
      rejects((value) => byMime(pretend<MimePattern>(value)), pattern, message);
    }
    const extensions = extensionCases({
      '': `byExt(): "" is not an extension such as 'pdf'.`,
      ' ': `byExt(): " " is not an extension such as 'pdf'.`,
      '.': `byExt(): "." is not an extension such as 'pdf'.`,
      'tar.gz': `byExt(): "tar.gz" is not an extension such as 'pdf'.`,
      'a/b': `byExt(): "a/b" is not an extension such as 'pdf'.`,
    });
    for (const [extension, message] of Object.entries(extensions)) {
      rejects((value) => byExt(pretend<Extension>(value)), extension, message);
    }
  });

  test('a call needs at least one pattern, and a plain string names the guard', () => {
    expectTypeOf(byMime).parameters.not.toExtend<[]>();
    expectTypeOf(byExt).parameters.not.toExtend<[]>();
    expectTypeOf<
      CheckMimePattern<string>
    >().toEqualTypeOf<'byMime(): a string built at runtime has to be checked first, with MimePattern(value).'>();
    expectTypeOf<
      CheckExtension<string>
    >().toEqualTypeOf<'byExt(): a string built at runtime has to be checked first, with Extension(value).'>();
  });
});

describe('the guards', () => {
  test('Guard(value) returns the value, or throws the helper’s message', () => {
    expect(MimePattern('image/*')).toBe('image/*');
    expect(Extension('.pdf')).toBe('.pdf');
    expect(FolderPattern('/private/**')).toBe('/private/**');
    expect(FolderPath('/private')).toBe('/private');
    // A plain string type-checks and is checked when the guard runs.
    expect(thrown(() => MimePattern(asPlainString('pdf')))).toBe(
      `Expected MimePattern, received "pdf": "pdf" is not a MIME type such as 'application/pdf' or 'image/*'.`,
    );
    expect(thrown(() => FolderPath(asPlainString('/private/**')))).toMatch(
      /^Expected FolderPath, received "\/private\/\*\*": name the folder itself/,
    );
    expect(thrown(() => Extension(pretend<string>(7)))).toBe(
      'Expected Extension, received 7: not a string',
    );
  });

  test('a literal the guard would reject is a type error with its runtime message', () => {
    const cases = {
      MimePattern: guardCases('MimePattern', {
        pdf: `Expected MimePattern, received "pdf": "pdf" is not a MIME type such as 'application/pdf' or 'image/*'.`,
      }),
      Extension: guardCases('Extension', {
        'tar.gz': `Expected Extension, received "tar.gz": "tar.gz" is not an extension such as 'pdf'.`,
      }),
      FolderPattern: guardCases('FolderPattern', {
        private: `Expected FolderPattern, received "private": start the path with "/" (the top of the Media Library): inFolder('/private').`,
        '/a/*/b': `Expected FolderPattern, received "/a/*/b": "*" and "**" are only allowed as the last segment: inFolder('/a/b/*') for the folders directly inside, inFolder('/a/b/**') for the folder and everything below.`,
      }),
      FolderPath: guardCases('FolderPath', {
        '/private/*': `Expected FolderPath, received "/private/*": name the folder itself, without "*" or "**": those are inFolder() wildcards, and inFolder() can't target a folder whose name contains "*".`,
      }),
    };
    const guards = { MimePattern, Extension, FolderPattern, FolderPath };
    for (const [name, table] of Object.entries(cases)) {
      for (const [value, message] of Object.entries(table)) {
        rejects((v) => guards[name as keyof typeof guards](asPlainString(v)), value, message);
      }
    }
  });

  test('a refused value throws a BrandError with the helper’s problem as its reason', () => {
    let error: unknown;
    try {
      FolderPattern(asPlainString('private'));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BrandError);
    expect(error).toMatchObject({
      brand: 'FolderPattern',
      value: 'private',
      reason: `start the path with "/" (the top of the Media Library): inFolder('/private').`,
    });
  });

  test('byExt() also takes a DottedExtension from @branded-types/guards', () => {
    expectTypeOf(() => byExt(DottedExtension(asPlainString('.pdf')))).returns.not.toBeNever();
  });

  test('a guard takes a value it already checked', () => {
    const checked = FolderPattern(asPlainString('/private/**'));
    expectTypeOf(() => FolderPattern(checked)).returns.toEqualTypeOf<FolderPattern>();
    expectTypeOf(() =>
      FolderPattern(FolderPath('/private')),
    ).returns.toEqualTypeOf<FolderPattern>();
  });

  test('.is() narrows and never throws; .assert() narrows or throws', () => {
    const value: unknown = '/private';
    if (FolderPath.is(value)) expectTypeOf(value).toEqualTypeOf<FolderPath>();
    expect(FolderPath.is('/private')).toBe(true);
    expect(FolderPath.is('/private/*')).toBe(false);
    expect(FolderPattern.is('/private/*')).toBe(true);
    expect(MimePattern.is(null)).toBe(false);
    expect(Extension.is('tar.gz')).toBe(false);
    const mime: string = asPlainString('image/png');
    MimePattern.assert(mime);
    expectTypeOf(mime).toEqualTypeOf<MimePattern>();
    expect(() => {
      Extension.assert('');
    }).toThrow(/not an extension/);
  });

  test('a FolderPath is a FolderPattern, not the other way round', () => {
    expectTypeOf<FolderPath>().toExtend<FolderPattern>();
    expectTypeOf<FolderPattern>().not.toExtend<FolderPath>();
    expectTypeOf<MimePattern>().not.toExtend<Extension>();
  });
});

describe('byRole() names', () => {
  test('suggests Strapi’s own roles and takes any custom name', () => {
    expectTypeOf<'strapi-editor'>().toExtend<NonNullable<ByRoleOptions['admin']>[number]>();
    expectTypeOf<'authenticated'>().toExtend<
      NonNullable<ByRoleOptions['usersPermissions']>[number]
    >();
    expectTypeOf(byRole).toBeCallableWith({ admin: ['Reviewer', asPlainString('Custom')] });
  });
});
