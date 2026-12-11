import { Readable } from 'node:stream';
import { buffer as readStream } from 'node:stream/consumers';

import { type BoundMethod, type ChildRoute, isRecord } from './child.ts';
import { type RouterConfig, readConfig } from './config.ts';
import { describeError, payloadTooLargeError, routerError } from './errors.ts';
import { FormatRoutes } from './format-routes.ts';
import { currentStrapi, strapiUtils } from './strapi.ts';
import type {
  CheckFileSizeOptions,
  RouterFile,
  RouterMetadata,
  RouterProvider,
  RouteTestContext,
} from './types.ts';

/** Fields of the provider's copy of the file that are never copied back onto Strapi's file. */
const NOT_COPIED_BACK = new Set(['provider_metadata', 'stream', 'buffer', 'getStream']);

function displayName(file: RouterFile): string {
  if (typeof file.name === 'string' && file.name !== '') return file.name;
  return `${file.hash}${file.ext ?? ''}`;
}

function routeList(names: readonly string[]): string {
  return names.join(', ');
}

/**
 * The context route tests receive. `strapi` is read lazily, so tests that don't use it work
 * outside a running Strapi too.
 */
function testContext(): RouteTestContext {
  return Object.freeze({
    get strapi() {
      const strapi = currentStrapi();
      if (strapi === undefined) {
        throw routerError('the Strapi instance is not available (is Strapi running?).');
      }
      return strapi;
    },
  });
}

/** Reads the router's metadata from a stored file (or format), if it has any. */
export function readRouterMetadata(file: RouterFile): RouterMetadata | undefined {
  const metadata = file.provider_metadata;
  if (!isRecord(metadata)) return undefined;
  const router = metadata['router'];
  if (!isRecord(router) || router['v'] !== 1) return undefined;
  const primary = router['primary'];
  const targets = router['targets'];
  if (typeof primary !== 'string' || !isRecord(targets)) return undefined;
  const parsed: Record<string, { provider_metadata: unknown }> = {};
  for (const [name, target] of Object.entries(targets)) {
    parsed[name] = { provider_metadata: isRecord(target) ? target['provider_metadata'] : null };
  }
  return { v: 1, primary, targets: parsed };
}

function childMetadata(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

async function toBuffer(file: RouterFile): Promise<Buffer> {
  if (file.buffer !== undefined) return file.buffer;
  if (file.stream !== undefined) return readStream(file.stream);
  const getStream: unknown = file['getStream'];
  if (typeof getStream === 'function') {
    const stream: unknown = Reflect.apply(getStream, file, []);
    if (stream instanceof Readable) return readStream(stream);
  }
  throw routerError(`"${displayName(file)}" has neither a stream nor a buffer to upload.`);
}

function toStream(file: RouterFile): Readable | NodeJS.ReadableStream {
  if (file.stream !== undefined) return file.stream;
  if (file.buffer !== undefined) return Readable.from([file.buffer]);
  const getStream: unknown = file['getStream'];
  if (typeof getStream === 'function') {
    const stream: unknown = Reflect.apply(getStream, file, []);
    if (stream instanceof Readable) return stream;
  }
  throw routerError(`"${displayName(file)}" has neither a stream nor a buffer to upload.`);
}

/**
 * Hands a file to a child's `uploadStream` (preferred, like Strapi) or `upload`, converting between
 * a stream and a buffer when the child only has the other one.
 */
async function sendUpload(child: ChildRoute, view: RouterFile): Promise<void> {
  const { uploadStream, upload } = child.methods;
  if (uploadStream !== undefined && (view.stream !== undefined || upload === undefined)) {
    view.stream = toStream(view);
    delete view.buffer;
    await uploadStream(view, child.actionOptions.uploadStream);
    return;
  }
  // `initChild` guarantees one of the two exists.
  const method = upload ?? uploadStream;
  if (method === undefined) throw routerError(`route "${child.name}" cannot upload.`);
  view.buffer = await toBuffer(view);
  delete view.stream;
  await method(view, child.actionOptions.upload);
}

/** Copies what the child set on its copy of the file back onto Strapi's file, plus the metadata. */
function adoptUpload(file: RouterFile, view: RouterFile, routeName: string): void {
  for (const [key, value] of Object.entries(view)) {
    if (NOT_COPIED_BACK.has(key)) continue;
    if (file[key] !== value) file[key] = value;
  }
  const metadata: RouterMetadata = {
    v: 1,
    primary: routeName,
    targets: { [routeName]: { provider_metadata: childMetadata(view.provider_metadata) } },
  };
  file.provider_metadata = { router: metadata };
}

/** The child's own view of a file being uploaded: a shallow copy without router metadata. */
function uploadView(file: RouterFile): RouterFile {
  const view: RouterFile = { ...file };
  delete view.provider_metadata;
  return view;
}

type StoredLocation = {
  readonly route: ChildRoute;
  /** The file as the child stored it: its own `provider_metadata`. */
  readonly view: RouterFile;
};

/** Creates the router provider instance Strapi uses. */
export function createRouter(options: unknown): RouterProvider {
  const config: RouterConfig = readConfig(options);
  const routes = [...config.routes.values()];
  const formatRoutes = new FormatRoutes(config.formatRouteTtlMs);
  /** Route decided per file *object*: `checkFileSize` and `upload` get the same object. */
  const decisions = new WeakMap<object, Promise<string>>();

  function getRoute(name: string): ChildRoute {
    const route = config.routes.get(name);
    if (route === undefined) {
      throw routerError(
        `route "${name}" is not configured (configured: ${routeList([...config.routes.keys()])}).`,
      );
    }
    return route;
  }

  async function runTests(file: RouterFile): Promise<string> {
    const snapshot: Readonly<RouterFile> = Object.freeze({ ...file });
    const context = testContext();
    const results = await Promise.all(
      routes.map(async (route) => {
        try {
          return await route.test(snapshot, context);
        } catch (error) {
          throw routerError(
            `route "${route.name}": test() threw for "${displayName(file)}": ${describeError(error)}`,
          );
        }
      }),
    );
    const matches = routes.filter((_, index) => results[index] === true).map((route) => route.name);

    const [only, ...others] = matches;
    if (only !== undefined && others.length === 0) return only;
    if (only !== undefined) {
      throw routerError(
        `"${displayName(file)}" matched ${String(matches.length)} routes (${routeList(matches)}); exactly one is required.`,
      );
    }
    if (config.fallback !== undefined) return config.fallback;
    throw routerError(
      `"${displayName(file)}" matched no route (${routeList(routes.map((route) => route.name))}) and no "fallback" is configured; exactly one is required.`,
    );
  }

  /**
   * The route of an original (tests, memoised per file object) or of an image format (its
   * original's route). Synchronous up to returning the promise.
   */
  function decide(file: RouterFile): Promise<string> {
    const decided = decisions.get(file);
    if (decided !== undefined) return decided;

    let route: Promise<string> | undefined;
    if (typeof file.mainHash === 'string') {
      // Data-transfer restore of a format: it names its original.
      route = formatRoutes.waitFor(file.mainHash, displayName(file));
    } else if (!('folderPath' in file)) {
      // Strapi's original files always carry `folderPath`; its image formats never do.
      route = formatRoutes.findByFormatHash(file.hash);
    }
    route ??= runTests(file);
    decisions.set(file, route);
    return route;
  }

  /** Decides the route and, for originals, records it so the formats can follow. */
  function decideForUpload(file: RouterFile): Promise<string> {
    const route = decide(file);
    formatRoutes.remember(file.hash, route);
    return route;
  }

  /** Where a stored file (or format) lives: its router metadata, or the legacy route. */
  function locate(file: RouterFile, action: string): StoredLocation {
    const metadata = readRouterMetadata(file);
    if (metadata !== undefined) {
      const route = config.routes.get(metadata.primary);
      if (route === undefined) {
        throw routerError(
          `cannot ${action} "${displayName(file)}": it was stored by route "${metadata.primary}", which is not configured anymore (configured: ${routeList([...config.routes.keys()])}).`,
        );
      }
      return {
        route,
        view: {
          ...file,
          provider_metadata: childMetadata(metadata.targets[metadata.primary]?.provider_metadata),
        },
      };
    }
    if (config.legacyRoute !== undefined) {
      return { route: getRoute(config.legacyRoute), view: { ...file } };
    }
    throw routerError(
      `cannot ${action} "${displayName(file)}": it has no router metadata (it was probably stored before the router was installed) and neither "legacyRoute" nor "fallback" is configured.`,
    );
  }

  async function isRoutePrivate(route: ChildRoute): Promise<boolean> {
    const isPrivate = route.methods.isPrivate;
    return isPrivate === undefined ? false : (await isPrivate()) === true;
  }

  async function signWith(
    route: ChildRoute,
    view: RouterFile,
    method: BoundMethod,
  ): Promise<{ url: string }> {
    const result = await method(view, route.actionOptions.getSignedUrl);
    if (!isRecord(result) || typeof result['url'] !== 'string') {
      throw routerError(
        `route "${route.name}": getSignedUrl() must return { url: string } (file "${displayName(view)}").`,
      );
    }
    return { url: result['url'] };
  }

  async function upload(file: RouterFile): Promise<void> {
    const routeName = await decideForUpload(file);
    const view = uploadView(file);
    await sendUpload(getRoute(routeName), view);
    adoptUpload(file, view, routeName);
  }

  async function replaceStream(newFile: RouterFile, oldFile: RouterFile): Promise<void> {
    const decided = decideForUpload(newFile);
    const old = locate(oldFile, 'replace');
    const routeName = await decided;
    const route = getRoute(routeName);
    const view = uploadView(newFile);
    const { replaceStream: childReplaceStream, replace: childReplace } = route.methods;

    if (old.route === route && childReplaceStream !== undefined) {
      view.stream = toStream(view);
      delete view.buffer;
      await childReplaceStream(view, old.view);
    } else if (old.route === route && childReplace !== undefined) {
      view.buffer = await toBuffer(view);
      delete view.stream;
      await childReplace(view, old.view);
    } else {
      // Different route (or no replace support): same as Strapi's own fallback.
      await old.route.delete(old.view, old.route.actionOptions.delete);
      await sendUpload(route, view);
    }
    adoptUpload(newFile, view, routeName);
  }

  async function signUnknown(file: RouterFile): Promise<{ url: string }> {
    // No router metadata: a pre-router file, or a URL found in richtext/blocks (Strapi passes only
    // { url, hash, ext, provider }). Offer it to the legacy route first, then every other private
    // route; a route owns the URL if it changes it (Strapi's own rule for richtext URLs).
    const url = file.url ?? '';
    const legacy = config.legacyRoute === undefined ? [] : [getRoute(config.legacyRoute)];
    const candidates = [...legacy, ...routes.filter((route) => !legacy.includes(route))];
    for (const route of candidates) {
      const method = route.methods.getSignedUrl;
      if (method === undefined || !(await isRoutePrivate(route))) continue;
      const signed = await signWith(route, { ...file }, method);
      if (signed.url !== '' && signed.url !== url) return signed;
    }
    return { url };
  }

  const provider: RouterProvider = {
    upload,
    uploadStream: upload,

    async delete(file: RouterFile): Promise<void> {
      const { route, view } = locate(file, 'delete');
      await route.delete(view, route.actionOptions.delete);
    },

    async checkFileSize(file: RouterFile, sizeOptions?: CheckFileSizeOptions): Promise<void> {
      const route = getRoute(await decide(file));
      const childCheck = route.methods.checkFileSize;
      if (childCheck !== undefined) {
        await childCheck(uploadView(file), sizeOptions ?? {});
        return;
      }
      // Strapi's default check (packages/core/upload/server/src/register.ts:141-148).
      const sizeLimit = sizeOptions?.sizeLimit;
      const sizeInKb = file.size ?? 0;
      if (
        sizeLimit !== undefined &&
        sizeLimit > 0 &&
        strapiUtils.file.kbytesToBytes(sizeInKb) > sizeLimit
      ) {
        const name = file.originalFilename ?? displayName(file);
        throw payloadTooLargeError(
          `${name} exceeds size limit of ${strapiUtils.file.bytesToHumanReadable(sizeLimit)}.`,
          { code: 'SizeLimitExceeded', limit: sizeLimit },
        );
      }
    },

    async getSignedUrl(file: RouterFile): Promise<{ url: string }> {
      if (readRouterMetadata(file) === undefined) return signUnknown(file);
      const { route, view } = locate(file, 'sign');
      const method = route.methods.getSignedUrl;
      if (method === undefined || !(await isRoutePrivate(route))) return { url: file.url ?? '' };
      return signWith(route, view, method);
    },

    async isPrivate(): Promise<boolean> {
      const answers = await Promise.all(routes.map(isRoutePrivate));
      return answers.includes(true);
    },
  };

  if (routes.some((route) => route.methods.replace ?? route.methods.replaceStream)) {
    provider.replaceStream = replaceStream;
  }

  return provider;
}
