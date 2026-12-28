import type {
  UploadProviderInstance,
  UploadProviderModule,
} from '@all1ndev/strapi-provider-upload-router';

/** The methods that set a file's `url`; the file is the first argument of each. */
const urlSetters = ['upload', 'uploadStream', 'replace', 'replaceStream'] as const;

/**
 * Only for the transfer run of scripts/e2e.ts (`UPLOADS_ORIGIN`): stores absolute URLs for a
 * provider that sets relative ones, like `@strapi/provider-upload-local`'s `/uploads/<file>`.
 * `strapi export` and `strapi transfer` read the files of a provider that isn't `local` (the
 * router) with `fetch(file.url)`, which needs an absolute URL.
 */
export function withOrigin<TOptions>(
  module: UploadProviderModule<TOptions>,
  origin: string,
): { init(options: TOptions): UploadProviderInstance } {
  const init = (options: TOptions): UploadProviderInstance =>
    'init' in module ? module.init(options) : module.default.init(options);
  return {
    init(options) {
      const instance = init(options);
      const wrapped: UploadProviderInstance = { ...instance };
      for (const method of urlSetters) {
        const original: unknown = Reflect.get(instance, method);
        if (typeof original !== 'function') continue;
        Reflect.set(wrapped, method, async (file: { url?: string }, ...rest: unknown[]) => {
          await Reflect.apply(original, instance, [file, ...rest]);
          if (file.url?.startsWith('/') === true) file.url = `${origin}${file.url}`;
        });
      }
      return wrapped;
    },
  };
}
