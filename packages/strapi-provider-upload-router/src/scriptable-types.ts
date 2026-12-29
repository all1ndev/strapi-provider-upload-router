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

/** Legacy browser code: Flash, HTML Applications, HTML components, VBScript. */
const LEGACY: readonly string[] = [
  'application/x-shockwave-flash',
  'application/hta',
  'text/x-component',
  'text/vbscript',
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
 * MIME types whose files run script in the reader's browser when served inline, as a public
 * bucket serves them: HTML, XHTML and XML, JavaScript, legacy browser code, and shell and
 * server-side scripts. Pass them to the upload plugin's `security.deniedTypes`, so Strapi refuses
 * them before any route sees them. Decide about SVG (and generic XML) with `svg`. Returns a new
 * array each call.
 *
 * Strapi checks the client's declared type, the type of the file's extension and the type it
 * detects from the content. An extension it has no type for (`.phtml`), declared as
 * `application/octet-stream`, isn't caught, and is then stored and served as
 * `application/octet-stream`, which browsers download. An `allowedTypes` list is the stronger
 * guard; this list covers what slips past a broad one (`text/*`, `application/*`).
 *
 * @example
 * // config/plugins.ts
 * upload: { config: { security: { deniedTypes: scriptableMimeTypes({ svg: true }) } } }
 */
export function scriptableMimeTypes(options: ScriptableMimeTypesOptions): string[] {
  const svg: unknown = isRecord(options) ? options.svg : undefined;
  if (typeof svg !== 'boolean') {
    throw routerError(
      'scriptableMimeTypes() needs { svg: true } to include image/svg+xml, or { svg: false } to leave it out.',
    );
  }
  return svg ? [...SCRIPTABLE, ...SVG_AND_XML] : [...SCRIPTABLE];
}
