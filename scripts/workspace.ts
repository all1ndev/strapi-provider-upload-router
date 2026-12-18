/** Reads pnpm-workspace.yaml for the scripts: the few shapes this repo's file uses, no YAML library. */
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const root: string = path.resolve(import.meta.dirname, '..');
export const workspaceYaml: string = readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');

/** The lines under a top-level `key:`, up to the next top-level key. */
export function section(key: string): string {
  const lines = workspaceYaml.split('\n');
  const start = lines.indexOf(`${key}:`);
  if (start === -1) throw new Error(`pnpm-workspace.yaml has no top-level "${key}:"`);
  const length = lines.slice(start + 1).findIndex((line) => /^[^\s#]/.test(line));
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join('\n');
}

/** `name: value` entries at one indentation, with or without quotes around the name. */
export function entries(text: string, indent: number): Map<string, string> {
  const entry = new RegExp(`^ {${String(indent)}}(?:'([^']+)'|([^\\s:#']+)):\\s*(\\S+)\\s*$`);
  const found = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = entry.exec(line);
    const name = match?.[1] ?? match?.[2];
    const value = match?.[3];
    if (name !== undefined && value !== undefined) found.set(name, value.replace(/^'|'$/g, ''));
  }
  return found;
}

/** The catalog: package name to its one version. */
export const catalog: ReadonlyMap<string, string> = entries(section('catalog'), 2);

export function catalogVersion(name: string): string {
  const version = catalog.get(name);
  if (version === undefined) throw new Error(`${name} is not in the catalog`);
  return version;
}

/** The whole `packageExtensions:` block, as a workspace file of its own. */
export function packageExtensionsYaml(): string {
  return `packageExtensions:\n${section('packageExtensions')}`;
}
