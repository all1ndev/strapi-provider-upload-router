import { Readable } from 'node:stream';
import { buffer as readStream } from 'node:stream/consumers';

import { type BoundMethod, type ChildRoute, isRecord } from './child.ts';
import { type RouterConfig, readConfig } from './config.ts';
import { displayName, evaluateRoutes, routeList, testContext } from './decide.ts';
import {
  describeError,
  isRouterError,
  payloadTooLargeError,
  publicRouterError,
  routerError,
} from './errors.ts';
import { FormatRoutes } from './format-routes.ts';
import { uploaderOf } from './matchers.ts';
import { childMetadata, readRouterMetadata, routerProviderMetadata } from './metadata.ts';
import { currentStrapi, strapiUtils } from './strapi.ts';
import type {
  CheckFileSizeOptions,
  RouteEvent,
  RouterErrorEvent,
  RouterFile,
  RouterHooks,
  RouterProvider,
} from './types.ts';

/** Fields of the provider's copy of the file that are never copied back onto Strapi's file. */
const NOT_COPIED_BACK = new Set(['provider_metadata', 'stream', 'buffer', 'getStream']);

/** Fields left out of the hooks' copy of a file: hooks get no file content, and can't consume it. */
const CONTENT_FIELDS = new Set(['stream', 'buffer', 'getStream']);

/** The frozen copy of a file that `onRoute` and `onError` receive: everything but the content. */
function hookSnapshot(file: RouterFile): Readonly<RouterFile> {
  const snapshot: RouterFile = { hash: file.hash };
  for (const [key, value] of Object.entries(file)) {
    if (!CONTENT_FIELDS.has(key)) snapshot[key] = value;
  }
  return Object.freeze(snapshot);
}

/** Where log messages go: the `debug` option's function, or Strapi's logger. */
function logger(debug: RouterHooks['debug']): ((message: string) => void) | undefined {
  if (typeof debug === 'function') return debug;
  if (debug !== true) return undefined;
  return (message) => {
    const strapi = currentStrapi();
    // eslint-disable-next-line no-console -- outside Strapi (tests, scripts) there is no logger
    if (strapi === undefined) console.info(message);
    else strapi.log.info(message);
  };
}

function logError(message: string): void {
  const strapi = currentStrapi();
  // eslint-disable-next-line no-console -- outside Strapi (tests, scripts) there is no logger
  if (strapi === undefined) console.error(message);
  else strapi.log.error(message);
}

/** Whether the request in progress came through the Content API (`/api/upload`, `/api/...`). */
function inContentApiRequest(): boolean {
  const strapi = currentStrapi();
  if (strapi === undefined) return false;
  try {
    return uploaderOf(strapi)?.api === 'content-api';
  } catch {
    return false;
  }
}

/** Strapi's default image breakpoints (`upload/services/image-manipulation.ts:219-226`). */
const DEFAULT_BREAKPOINTS = ['large', 'medium', 'small'];

/** The format keys Strapi can generate: `thumbnail` plus the configured breakpoints. */
function formatKeys(): string[] {
  let breakpoints: unknown;
  try {
    breakpoints = currentStrapi()?.config.get('plugin::upload.breakpoints');
  } catch {
    breakpoints = undefined;
  }
  return ['thumbnail', ...(isRecord(breakpoints) ? Object.keys(breakpoints) : DEFAULT_BREAKPOINTS)];
}

/**
 * Whether a file without `folderPath` has the shape of a Strapi image format: dimensions, and a
 * name and hash both prefixed with a format key (`resizeFileTo`, `image-manipulation.ts:115-130`).
 */
function looksLikeFormat(file: RouterFile): boolean {
  const { name } = file;
  if (typeof file.width !== 'number' || typeof name !== 'string') return false;
  return formatKeys().some((key) => file.hash.startsWith(`${key}_`) && name.startsWith(`${key}_`));
}

/** Calls a hook without awaiting it; a hook that throws or rejects is logged, never rethrown. */
function notify<TEvent>(
  name: string,
  hook: ((event: TEvent) => void | Promise<void>) | undefined,
  event: TEvent,
): void {
  if (hook === undefined) return;
  const report = (error: unknown): void => {
    logError(`Upload router: the ${name} hook threw: ${describeError(error)}`);
  };
  try {
    const result: unknown = hook(event);
    if (result instanceof Promise) result.catch(report);
  } catch (error) {
    report(error);
  }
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
  file.provider_metadata = routerProviderMetadata(routeName, view.provider_metadata);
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

  const { hooks } = config;
  const log = logger(hooks.debug);

  function routed(event: RouteEvent): void {
    log?.(
      `Upload router: "${displayName(event.file)}" -> route "${event.route}" (${
        event.reason === 'format'
          ? 'image format, follows its original'
          : event.reason === 'restore'
            ? 'restored format, follows its original'
            : event.reason === 'fallback'
              ? 'no test matched, fallback'
              : 'test matched'
      })`,
    );
    notify('onRoute', hooks.onRoute, event);
  }

  function failed(
    action: RouterErrorEvent['action'],
    file: RouterFile,
    route: string | undefined,
    error: unknown,
  ): void {
    const snapshot = hookSnapshot(file);
    log?.(
      `Upload router: ${action} failed for "${displayName(snapshot)}"${
        route === undefined ? '' : ` (route "${route}")`
      }: ${describeError(error).replace(/^Upload router: /, '')}`,
    );
    notify('onError', hooks.onError, { action, file: snapshot, route, error });
  }

  async function runTests(file: RouterFile): Promise<string> {
    const snapshot: Readonly<RouterFile> = Object.freeze({ ...file });
    const decision = await evaluateRoutes(routes, config.fallback, snapshot, testContext());
    if (decision.route === undefined) throw routerError(decision.error ?? 'no route.');
    routed({
      file: hookSnapshot(snapshot),
      route: decision.route,
      reason: decision.reason === 'fallback' ? 'fallback' : 'match',
      decision,
    });
    return decision.route;
  }

  /**
   * The route of an original (tests, memoised per file object) or of an image format (its
   * original's route). Synchronous up to returning the promise.
   */
  function decide(file: RouterFile): Promise<string> {
    const decided = decisions.get(file);
    if (decided !== undefined) return decided;

    let route: Promise<string> | undefined;
    let reason: 'format' | 'restore' | undefined;
    if (typeof file.mainHash === 'string') {
      // Data-transfer restore of a format: it names its original.
      route = formatRoutes.waitFor(file.mainHash, displayName(file));
      reason = 'restore';
    } else if (!('folderPath' in file)) {
      // Strapi's original files always carry `folderPath`; its image formats never do.
      route = formatRoutes.findByFormatHash(file.hash);
      reason = 'format';
      if (route === undefined && looksLikeFormat(file)) {
        // Never run the tests on a format: without folder information it could match a route its
        // original didn't (a private image's thumbnail in the public bucket).
        route = Promise.reject(
          routerError(
            `cannot route the image format "${displayName(file)}": the router doesn't know where its original went (it remembers that for "formatRouteTtlMs", ${String(config.formatRouteTtlMs)} ms, in this process).`,
          ),
        );
      }
    }
    if (route !== undefined && reason !== undefined) {
      const formatReason = reason;
      const snapshot = hookSnapshot(file);
      route.then(
        (name) => {
          routed({ file: snapshot, route: name, reason: formatReason });
        },
        () => undefined,
      );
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

  /**
   * Runs a router action; when it fails, reports it (`onError`, debug log) with the route it had
   * reached, then rethrows.
   */
  async function guard<T>(
    action: RouterErrorEvent['action'],
    file: RouterFile,
    run: (reached: (route: string) => void) => Promise<T>,
  ): Promise<T> {
    let route: string | undefined;
    try {
      return await run((name) => {
        route = name;
      });
    } catch (error) {
      failed(action, file, route, error);
      if (isRouterError(error) && inContentApiRequest()) {
        // Router messages name routes and can carry a route test's own error: log them, and give
        // the Content API client a generic message. The admin keeps the full message.
        logError(describeError(error));
        throw publicRouterError(
          action === 'upload' || action === 'replace' || action === 'checkFileSize',
        );
      }
      throw error;
    }
  }

  async function upload(file: RouterFile): Promise<void> {
    await guard('upload', file, async (reached) => {
      const routeName = await decideForUpload(file);
      reached(routeName);
      const view = uploadView(file);
      await sendUpload(getRoute(routeName), view);
      adoptUpload(file, view, routeName);
    });
  }

  async function replaceStream(newFile: RouterFile, oldFile: RouterFile): Promise<void> {
    await guard('replace', newFile, async (reached) => {
      const decided = decideForUpload(newFile);
      const old = locate(oldFile, 'replace');
      reached(old.route.name);
      const routeName = await decided;
      reached(routeName);
      await replaceIn(getRoute(routeName), newFile, old);
    });
  }

  async function replaceIn(
    route: ChildRoute,
    newFile: RouterFile,
    old: StoredLocation,
  ): Promise<void> {
    const routeName = route.name;
    const view = uploadView(newFile);
    const { replaceStream: childReplaceStream, replace: childReplace } = route.methods;

    // Options go third, as Strapi passes them since strapi/strapi#28105.
    if (old.route === route && childReplaceStream !== undefined) {
      view.stream = toStream(view);
      delete view.buffer;
      await childReplaceStream(view, old.view, route.actionOptions.replaceStream);
    } else if (old.route === route && childReplace !== undefined) {
      view.buffer = await toBuffer(view);
      delete view.stream;
      await childReplace(view, old.view, route.actionOptions.replace);
    } else if (old.route === route) {
      // Same route without replace support: Strapi's own fallback. The new file keeps the old
      // file's hash, so it can take the old file's key: delete first.
      await old.route.delete(old.view, old.route.actionOptions.delete);
      await sendUpload(route, view);
    } else {
      // Different route: upload first, so a failed upload leaves the old file in place.
      await sendUpload(route, view);
      try {
        await old.route.delete(old.view, old.route.actionOptions.delete);
      } catch (error) {
        // The replace fails and Strapi keeps the row on the old file, so remove the new copy.
        try {
          await route.delete(view, route.actionOptions.delete);
        } catch (cleanupError) {
          logError(
            `Upload router: could not remove the new copy of "${displayName(view)}" from route "${routeName}" after the replace failed: ${describeError(cleanupError)}`,
          );
        }
        throw error;
      }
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

  /** The route's own size check, or Strapi's default one. */
  async function checkSize(
    route: ChildRoute,
    file: RouterFile,
    sizeOptions: CheckFileSizeOptions | undefined,
  ): Promise<void> {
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
  }

  const provider: RouterProvider = {
    upload,
    uploadStream: upload,

    async delete(file: RouterFile): Promise<void> {
      await guard('delete', file, async (reached) => {
        const { route, view } = locate(file, 'delete');
        reached(route.name);
        await route.delete(view, route.actionOptions.delete);
      });
    },

    async checkFileSize(file: RouterFile, sizeOptions?: CheckFileSizeOptions): Promise<void> {
      await guard('checkFileSize', file, async (reached) => {
        const route = getRoute(await decide(file));
        reached(route.name);
        await checkSize(route, file, sizeOptions);
      });
    },

    async getSignedUrl(file: RouterFile): Promise<{ url: string }> {
      return guard('getSignedUrl', file, async (reached) => {
        if (readRouterMetadata(file) === undefined) return signUnknown(file);
        const { route, view } = locate(file, 'sign');
        reached(route.name);
        const method = route.methods.getSignedUrl;
        if (method === undefined || !(await isRoutePrivate(route))) return { url: file.url ?? '' };
        return signWith(route, view, method);
      });
    },

    async isPrivate(): Promise<boolean> {
      const answers = await Promise.all(routes.map(isRoutePrivate));
      return answers.includes(true);
    },
  };

  if (
    routes.some((route) => (route.methods.replace ?? route.methods.replaceStream) !== undefined)
  ) {
    provider.replaceStream = replaceStream;
  }

  return provider;
}
