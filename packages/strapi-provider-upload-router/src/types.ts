import type { Core, Data, Providers } from '@strapi/types';

/** A value or a promise of it: Strapi awaits what a provider method returns. */
export type Awaitable<T> = T | Promise<T>;

/**
 * Options Strapi (or a route's `actionOptions`) passes as the second argument of a provider
 * method. Strapi's own type (`Record<string, any>`).
 */
export type ActionOptions = Providers.Upload.ActionOptions;

/** The options Strapi passes to `checkFileSize`. Strapi's own type. */
export type CheckFileSizeOptions = Providers.Upload.CheckFileSizeOptions;

/**
 * Fields Strapi sets on files at upload time that `Providers.Upload.ProviderFile` doesn't list.
 * See the README ("Writing tests") for when each one is present.
 */
export type UploadTimeFields = {
  /** Set by Strapi only in some flows. */
  originalFilename?: string | undefined;
  /** Numeric folder id, on originals only. */
  folder?: number | null | undefined;
  /**
   * Strapi's folder path, on originals only: `'/'` for the root, otherwise built from folder
   * *path ids* (e.g. `'/1/4'`), never folder names.
   */
  folderPath?: string | undefined;
  /** Data-transfer restore only: the parent file's hash, on format uploads. */
  mainHash?: string | undefined;
  /**
   * The entries the upload attaches the file to: set for Content API uploads with `ref`, `refId`
   * and `field`, and for server code passing the same to Strapi's upload service. What
   * `forRelation()` reads.
   */
  related?: readonly RelatedEntry[] | undefined;
  /** Strapi's other fields (`getStream`, `tmpWorkingDirectory`, data-transfer's `type`, …). */
  [field: string]: unknown;
};

/** One entry an upload attaches the file to, as Strapi sets it in `file.related`. */
export type RelatedEntry = {
  /**
   * The upload's `ref`: a content type uid such as `'api::invoice.invoice'` (or a component's).
   * It comes from the request, so it's typed as any string.
   */
  readonly __type: string;
  /** The entry row's id. A `refId` sent as a numeric string in a form stays a string. */
  readonly id: Data.ID;
  /**
   * The media field (`field`). Strapi always sets it; `uploadedFile()` leaves it out when you
   * give no `field`.
   */
  readonly __pivot?: { readonly field: string };
};

/** A file as Strapi hands it to an upload provider: Strapi's type plus the upload-time fields. */
export type ProviderFile = Providers.Upload.ProviderFile & UploadTimeFields;

/** A stored file row or format, as `delete` receives it. */
export type StoredProviderFile = Providers.Upload.StoredProviderFile & UploadTimeFields;

/**
 * What `getSignedUrl` receives: a stored file, or for URLs found in rich text / blocks only
 * `{ url, hash, ext, path, provider }`.
 */
export type SignableProviderFile = Providers.Upload.SignableProviderFile & UploadTimeFields;

/**
 * Any file the router handles, from a full upload to a rich-text URL stub: everything but `hash`
 * may be missing. Route tests get this type, since Strapi doesn't guarantee more for files
 * uploaded by plugins or data-transfer.
 */
export type RouterFile = Partial<Providers.Upload.ProviderFile> & {
  hash: string;
} & UploadTimeFields;

/**
 * The object an upload provider's `init` returns: Strapi's own contract
 * (`Providers.Upload.Provider`).
 */
export type UploadProviderInstance = Providers.Upload.Provider;

/**
 * An upload provider module as you import it in `config/plugins`: an object with an `init`
 * function (a CJS provider's `module.exports`, or a default import of it). Namespace imports
 * (`import * as provider from '…'`) whose `init` is a named export, or whose `default` has
 * `init`, are accepted too.
 *
 * @template TOptions - The `providerOptions` the module's `init` takes.
 */
export type UploadProviderModule<TOptions = never> =
  | { init(options: TOptions): UploadProviderInstance }
  | { default: { init(options: TOptions): UploadProviderInstance } };

/** The `providerOptions` a provider module's `init` takes. */
export type ProviderOptionsOf<TModule> = TModule extends {
  init(options: infer TOptions): UploadProviderInstance;
}
  ? TOptions
  : TModule extends { default: { init(options: infer TOptions): UploadProviderInstance } }
    ? TOptions
    : never;

/**
 * Per-method options for one route's provider, like Strapi's own `actionOptions`. A `null` entry
 * (from `env.json()`, say) counts as missing, as in Strapi.
 */
export type RouteActionOptions = {
  readonly upload?: ActionOptions | null;
  readonly uploadStream?: ActionOptions | null;
  readonly delete?: ActionOptions | null;
  readonly getSignedUrl?: ActionOptions | null;
  /** Third argument of the provider's `replace(newFile, oldFile, options)`. */
  readonly replace?: ActionOptions | null;
  /** Third argument of the provider's `replaceStream(newFile, oldFile, options)`. */
  readonly replaceStream?: ActionOptions | null;
};

/** The second argument of a route test. */
export type RouteTestContext = {
  /**
   * The running Strapi instance (for example to query `strapi.db`). Strapi doesn't hand upload
   * providers its instance, so the router supplies it here; reading it outside a running Strapi
   * throws.
   */
  readonly strapi: Core.Strapi;
};

/**
 * Decides whether a route takes a file. Runs only for originals (never image formats), before the
 * upload. See the README for the fields available.
 */
export type RouteTest = (
  file: Readonly<RouterFile>,
  context: RouteTestContext,
) => boolean | Promise<boolean>;

/** The fields every route has, whatever its provider. */
export type RouteBase<TModule> = {
  /** Unique, non-empty. Stored in each file's `provider_metadata`: to rename a route with files, use `renameRoute()`. */
  readonly name: string;
  readonly test: RouteTest;
  /** The imported provider module, never a package name. */
  readonly provider: TModule;
  readonly actionOptions?: RouteActionOptions;
};

/**
 * One route whose `providerOptions` is checked against its provider module's `init` parameter.
 * Required when `init` requires options. Build it with `defineRoute()` so the module type is
 * inferred.
 *
 * @template TModule - The provider module.
 */
export type Route<TModule extends UploadProviderModule> = RouteBase<TModule> &
  (undefined extends ProviderOptionsOf<TModule>
    ? {
        /** Passed to the provider's `init()`. */
        readonly providerOptions?: ProviderOptionsOf<TModule>;
      }
    : {
        /** Passed to the provider's `init()`. */
        readonly providerOptions: ProviderOptionsOf<TModule>;
      });

/**
 * A route in {@link RouterProviderOptions}: any provider module, any `providerOptions`. Use
 * `defineRoute()` for each entry to have `providerOptions` checked against the module.
 */
export type AnyRoute = RouteBase<UploadProviderModule> & {
  /** Passed to the provider's `init()`. */
  readonly providerOptions?: unknown;
};

/**
 * The `providerOptions` of the router in `config/plugins`.
 *
 * @template TName - The route names. `defineRouter()` infers them; they default to `string`.
 */
export type RouterProviderOptions<TName extends string = string> = {
  readonly routes: readonly (AnyRoute & { readonly name: TName })[];
  /** Route used when no route's test matches. Without it, such uploads fail. */
  readonly fallback?: NoInfer<TName>;
  /**
   * Route that deletes and signs files with no router metadata (stored before the router was
   * installed). Defaults to `fallback`.
   */
  readonly legacyRoute?: NoInfer<TName>;
  /**
   * How long (ms) the router remembers which route an original went to, so its image formats can
   * follow it. Default 10 minutes.
   */
  readonly formatRouteTtlMs?: number;
} & RouterHooks<NoInfer<TName>>;

/**
 * Where an app registers its router (an interface, since only an interface merges with an app's
 * `declare module`), so the helpers that only get `strapi` (`renameRoute()`,
 * `migrateLegacyFiles()`, `reportStoredRoutes()`, `findMisroutedFiles()`) and
 * `readRouterMetadata()` know its route names. Register it once, in any file the app compiles:
 *
 * @example
 * declare module '@all1ndev/strapi-provider-upload-router' {
 *   interface Register {
 *     router: ReturnType<typeof createUploadRouter>;
 *   }
 * }
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions, @typescript-eslint/no-empty-object-type
export interface Register {}

/** The route names of a router's options, such as `'public' | 'private'`. */
export type RouteNameOf<TOptions> = TOptions extends {
  readonly routes: readonly (infer TRoute)[];
}
  ? TRoute extends { readonly name: infer TName extends string }
    ? TName
    : never
  : never;

/**
 * The registered router's route names (see {@link Register}), or `string` when no router is
 * registered.
 */
export type RouteName = Register extends { readonly router: infer TOptions }
  ? RouteNameOf<TOptions>
  : string;

/**
 * A route name read from stored files: a configured route's name, or any other string, since
 * stored rows can name routes that were renamed or removed.
 */
export type StoredRouteName = RouteName | (string & {});

/**
 * How the router decided where a file goes: each route's test result, the matches, and either the
 * route or the error. `explainRoute()` returns it; `onRoute` receives it for originals.
 */
export type RouteDecision<TName extends string = string> = {
  /** Names of the routes whose test returned `true`, in config order. */
  readonly matched: readonly TName[];
  /**
   * Each route's test outcome: what it returned, or what it threw. A test that returns anything
   * but `true` or `false` counts as having thrown.
   */
  readonly tests: Readonly<
    Record<TName, { readonly result: boolean } | { readonly threw: string }>
  >;
} & (
  | {
      /** `'match'`: exactly one test matched. `'fallback'`: none matched and `fallback` took it. */
      readonly reason: 'match' | 'fallback';
      /** The route the file goes to. */
      readonly route: TName;
      readonly error: undefined;
    }
  | {
      /** Why the upload fails. */
      readonly reason: 'no-match' | 'several-matches' | 'test-threw';
      readonly route: undefined;
      /** The error message the router throws. */
      readonly error: string;
    }
);

/** What `onRoute` receives each time the router decides where an uploaded file goes. */
export type RouteEvent<TName extends string = string> = {
  /** A frozen copy of the file, without its content (`buffer`, `stream` and `getStream`). */
  readonly file: Readonly<RouterFile>;
  readonly route: TName;
} & (
  | {
      /** An original, routed by the tests. */
      readonly reason: 'match' | 'fallback';
      /** Every test's outcome. */
      readonly decision: Extract<RouteDecision<TName>, { readonly route: TName }>;
    }
  | {
      /**
       * `'format'`: an image format, following its original. `'restore'`: a format restored by
       * `strapi import`/`transfer`.
       */
      readonly reason: 'format' | 'restore';
      readonly decision?: never;
    }
);

/** What `onError` receives when a router action fails (the error is still thrown to Strapi). */
export type RouterErrorEvent<TName extends string = string> = {
  readonly action: 'upload' | 'replace' | 'delete' | 'getSignedUrl' | 'checkFileSize';
  /** A frozen copy of the file, without its content (`buffer`, `stream` and `getStream`). */
  readonly file: Readonly<RouterFile>;
  /** The route involved, when the router got that far. */
  readonly route: TName | undefined;
  readonly error: unknown;
};

/**
 * Optional callbacks and logging. Hooks run without being awaited and never fail an upload.
 *
 * The hooks are declared as methods, so options typed with their route names (from
 * `defineRouter()`) still fit where `RouterProviderOptions` with any name is expected.
 */
export type RouterHooks<TName extends string = string> = {
  /** Called once per uploaded file (original or format) with the route it goes to. */
  onRoute?(event: RouteEvent<TName>): void | Promise<void>;
  /** Called when an upload, replace, delete, signing or size check fails, before it's rethrown. */
  onError?(event: RouterErrorEvent<TName>): void | Promise<void>;
  /**
   * Log every routing decision and error: `true` uses Strapi's logger (`info` level), a function
   * receives each message instead. Messages name the file, so this is meant for development.
   */
  readonly debug?: boolean | ((message: string) => void);
};

/** What the router stores in `file.provider_metadata` (originals and each format). */
export type RouterMetadata<TName extends string = string> = {
  readonly v: 1;
  readonly primary: TName;
  /** The routes that hold the file, by name: always `primary`, not every configured route. */
  readonly targets: Readonly<Partial<Record<TName, { readonly provider_metadata: unknown }>>>;
};

/**
 * The provider instance the router returns to Strapi. It satisfies Strapi's
 * `Providers.Upload.Provider` (checked by a type test); its parameters are wider than Strapi's
 * because plugins, data-transfer and rich-text signing pass files with fewer fields.
 */
export type RouterProvider = {
  upload(file: RouterFile): Promise<void>;
  uploadStream(file: RouterFile): Promise<void>;
  /** Only present when at least one route's provider has `replace` or `replaceStream`. */
  replaceStream?(newFile: RouterFile, oldFile: RouterFile): Promise<void>;
  delete(file: RouterFile): Promise<void>;
  checkFileSize(file: RouterFile, options?: CheckFileSizeOptions): Promise<void>;
  getSignedUrl(file: RouterFile): Promise<{ url: string }>;
  isPrivate(): Promise<boolean>;
};
