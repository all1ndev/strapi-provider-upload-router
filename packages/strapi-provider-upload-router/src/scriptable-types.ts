import { routerError } from './errors.ts';
import { isRecord } from './guards.ts';

export type ScriptableMimeTypesOptions = {
  /**
   * Refuse SVG. An SVG opened on its own runs the scripts in it, but apps often need SVG logos
   * and icons, so the choice is yours: `true` to refuse SVG uploads, `false` to accept them (then
   * serve them from a bucket on another domain, or as downloads). `false` also leaves out
   * `application/xml` and `text/xml`: Strapi detects an SVG that starts with an XML declaration
   * (`<?xml …?>`) as `application/xml`, and would refuse it. Plain XML files, which can run script
   * the way SVG can, are then accepted too.
   */
  readonly svg: boolean;
};

/** HTML and XHTML pages (.html, .htm, .shtml, .xhtml, .xht). */
const HTML: readonly string[] = [
  'text/html',
  'application/xhtml+xml',
  'application/vnd.wap.xhtml+xml',
];

/**
 * Generic XML (.xml, .xsl, .xsd), which can hold XHTML elements and scripts. Strapi detects any
 * file starting with an XML declaration as `application/xml`, SVGs included.
 */
const GENERIC_XML: readonly string[] = ['application/xml', 'text/xml'];

/** XML formats that can hold XHTML and scripts, or style themselves with XSLT (.xslt, .rdf, .mathml). */
const XML: readonly string[] = [
  'application/xslt+xml',
  'text/xsl',
  'application/rdf+xml',
  'application/rss+xml',
  'application/atom+xml',
  'application/mathml+xml',
];

/** JavaScript (.js, .mjs, .cjs, .es, .jsx), which pages on the bucket's origin can load. */
const JAVASCRIPT: readonly string[] = [
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'text/x-javascript',
  'application/ecmascript',
  'application/x-ecmascript',
  'text/ecmascript',
  'text/jscript',
  'text/jsx',
  'application/node',
];

/**
 * Legacy browser code: Flash, HTML Applications, HTML components, VBScript, XAML browser
 * applications.
 */
const LEGACY: readonly string[] = [
  'application/x-shockwave-flash',
  'application/hta',
  'text/x-component',
  'text/vbscript',
  'application/x-ms-xbap',
];

/** Shell and server-side scripts, which run if a server or a user's machine executes them. */
const SCRIPTS: readonly string[] = [
  'application/x-sh',
  'text/x-shellscript',
  'application/x-csh',
  'application/x-httpd-php',
  'application/x-php',
  'application/php',
  'text/x-php',
  'application/x-perl',
  'text/x-perl',
  'text/x-python',
  'application/x-python',
];

/**
 * Types a browser renders as a page that can run script, or runs as script. The values are what
 * Strapi compares: a client's declared type, what `mime-types` (2.1.35, as @strapi/upload 5.68.0
 * uses) gives the file's extension, and what `file-type` detects.
 */
const SCRIPTABLE: readonly string[] = [...HTML, ...XML, ...JAVASCRIPT, ...LEGACY, ...SCRIPTS];

/** What `{ svg: true }` adds: SVG, and the generic XML type Strapi detects many SVGs as. */
const SVG_AND_XML: readonly string[] = ['image/svg+xml', ...GENERIC_XML];

/**
 * What may follow a type that a browser still reads as that type: HTTP whitespace, then
 * parameters (`;`) or another type (`,`, which the Fetch standard splits on), or nothing.
 */
const AFTER_TYPE = String.raw`(|[\t ;,]*)`;

/**
 * A `deniedTypes` pattern that also catches `type` with whitespace around it or parameters after it
 * (`text/html; charset=utf-8`, `text/html\t;charset=utf-8`, `text/html,`), which Strapi's exact
 * comparison lets through. Strapi turns a pattern with `*` into a regular expression, `^` + pattern
 * with each `*` made `.*` + `$`, and escapes nothing else, so the type's own `.` and `+` are escaped
 * here. Only the last part has a `*`, after a fixed start, so matching takes linear time on the
 * client's string:
 * https://github.com/strapi/strapi/blob/v5.68.0/packages/core/upload/server/src/utils/mime-validation.ts
 */
function withParameters(type: string): string {
  return String.raw`[\t ]{0,}` + type.replace(/[.+]/g, '\\$&') + AFTER_TYPE;
}

/**
 * A pattern for every `+xml` type under any top-level type, with or without parameters: browsers
 * render them all as XML (WHATWG MIME Sniffing's "XML MIME type"), which runs XHTML scripts.
 * `image/svg+xml` is left out with a lookahead, which Strapi passes through, so `svg` alone decides
 * about SVG. The top-level type and the subtype are runs of characters that can't cross `/`,
 * whitespace, `;` or `,`, not a `*`, so a long string can't make the match backtrack
 * quadratically.
 */
const ANY_XML_SUFFIX =
  String.raw`[\t ]{0,}(?!image/svg\+xml([\t ;,]|$))[^\t ;,/]{0,}/[^\t ;,]{0,}\+xml` + AFTER_TYPE;

/**
 * MIME types whose files run script in the reader's browser when served inline, as a public
 * bucket serves them: HTML, XHTML and XML (every `+xml` type but SVG, under any top-level type),
 * JavaScript, legacy browser code, and shell and server-side scripts. Pass them to the upload
 * plugin's `security.deniedTypes`, so Strapi refuses them before any route sees them. Decide about
 * SVG (and generic XML) with `svg`. Returns a new array each call.
 *
 * Each type is listed as itself and as a pattern that also catches it with parameters
 * (`text/html; charset=utf-8`), which a client can declare and Strapi would otherwise store.
 *
 * The `+xml` pattern also refuses data formats that are XML, such as GPX
 * (`application/gpx+xml`), KML and DASH manifests, even with `{ svg: false }`: filter them out of
 * the returned array (the one entry with `[^`) to accept those.
 *
 * Strapi checks the client's declared type, the type of the file's extension and the type it
 * detects from the content, so a deny list only catches types it names. A client can declare a
 * type no list has, and a file with an extension Strapi doesn't know, declared that way, is stored
 * and served with that type. An `allowedTypes` list naming only what you accept (`image/*`,
 * `application/pdf`) is what actually protects a public bucket; this list catches what a broad one
 * (`text/*`, `application/*`) lets through.
 *
 * @example
 * // config/plugins.ts
 * upload: { config: { security: { allowedTypes: ['image/*', 'application/pdf'], deniedTypes: scriptableMimeTypes({ svg: true }) } } }
 */
export function scriptableMimeTypes(options: ScriptableMimeTypesOptions): string[] {
  const svg: unknown = isRecord(options) ? options.svg : undefined;
  if (typeof svg !== 'boolean') {
    throw routerError(
      'scriptableMimeTypes() needs { svg: true } to include image/svg+xml, or { svg: false } to leave it out.',
    );
  }
  const types = svg ? [...SCRIPTABLE, ...SVG_AND_XML] : SCRIPTABLE;
  return [...types, ...types.map(withParameters), ANY_XML_SUFFIX];
}
