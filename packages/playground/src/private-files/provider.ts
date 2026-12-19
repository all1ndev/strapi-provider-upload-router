import * as fsProvider from 'test-provider-fs';

import { signPrivateUrl } from './signing';

/**
 * `test-provider-fs` with real signed URLs: it stays unchanged for unit tests (its `?signed=<n>`
 * is only a marker), while the playground serves private files only through a checked signature.
 */
export function init(options: fsProvider.FsProviderOptions): fsProvider.FsProvider {
  const provider = fsProvider.init(options);
  return {
    ...provider,
    getSignedUrl(file, callOptions) {
      const { url } = provider.getSignedUrl(file, callOptions);
      // Like test-provider-fs, leave URLs outside baseUrl alone.
      const pathname = url.split('?')[0] ?? '';
      if (!pathname.startsWith(`${options.baseUrl}/`)) return { url };
      return { url: signPrivateUrl(pathname) };
    },
  };
}
