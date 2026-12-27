import { describe, expect, test, vi } from 'vitest';

import { FORMAT_WAIT_MS, FormatRoutes } from '../src/format-routes.ts';
import { init, readRouterMetadata, type RouterFile } from '../src/index.ts';
import { fakeModule, format, original, stored, strapiReplace, strapiUpload } from './helpers.ts';

const SEQUENCES = 1000;
const STEPS = 12;
const TTL_MS = 1000;
/** Strapi's `thumbnail` plus the breakpoints stubbed below; one key contains `_`. */
const FORMAT_KEYS = ['thumbnail', 'large', 'x_large', 'small'] as const;
const BREAKPOINTS = { large: 1000, x_large: 2000, small: 500 };

type Random = {
  readonly int: (below: number) => number;
  readonly chance: (probability: number) => boolean;
  readonly pick: <T>(items: readonly T[]) => T;
  readonly some: <T>(items: readonly T[]) => T[];
};

/** A small seeded generator (mulberry32), so a failing sequence can be replayed by its seed. */
function seeded(seed: number): Random {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed: number = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const int = (below: number): number => Math.floor(next() * below);
  return {
    int,
    chance: (probability) => next() < probability,
    pick: (items) => {
      const item = items[int(items.length)];
      if (item === undefined) throw new Error('pick from an empty list');
      return item;
    },
    some: (items) => items.filter(() => next() < 0.6),
  };
}

type RouteName = 'private' | 'public';

/** An original the router has seen: where it should be, and when the router last recorded it. */
type Known = { file: RouterFile; route: RouteName | undefined; rememberedAt: number };

const expectedRoute = (file: RouterFile): RouteName =>
  file.folderPath === '/1' ? 'private' : 'public';
const storedRoute = (file: RouterFile): string | undefined => readRouterMetadata(file)?.primary;

/**
 * One generated sequence of uploads against a fresh router with a private route (folder `/1`) and
 * a public one. A format never has `folderPath`, so any format the tests saw would go public.
 */
async function runSequence(seed: number): Promise<void> {
  const random = seeded(seed);
  const context = `seed ${String(seed)}`;
  const tested: Readonly<RouterFile>[] = [];
  const module = fakeModule();
  const router = init({
    routes: [
      {
        name: 'private',
        test: (file) => {
          tested.push(file);
          if (file.name?.startsWith('boom') === true) throw new Error('this test fails');
          return file.folderPath === '/1';
        },
        provider: module,
        providerOptions: { id: 'private', private: true },
      },
      {
        name: 'public',
        test: (file) => {
          tested.push(file);
          return file.folderPath !== '/1';
        },
        provider: module,
        providerOptions: { id: 'public' },
      },
    ],
    formatRouteTtlMs: TTL_MS,
  });
  const known: Known[] = [];

  const newOriginal = (name?: string): RouterFile => {
    const file = original({ folderPath: random.pick(['/', '/1', '/2', '/1/3']) });
    // Originals may be named like a format; they still carry folderPath.
    file.name = name ?? `${random.pick(['', 'thumbnail_', 'x_large_'])}${file.name ?? ''}`;
    return file;
  };
  const formatsOf = (file: RouterFile): RouterFile[] =>
    random.some(FORMAT_KEYS).map((key) => format(key, file));
  const statuses = async (uploads: readonly Promise<void>[]): Promise<string[]> =>
    (await Promise.allSettled(uploads)).map((result) => result.status);

  /** An image as Strapi uploads it: the original first, its formats concurrently. */
  const image = async (fails: boolean): Promise<void> => {
    const file = newOriginal(fails ? 'boom.png' : undefined);
    const formats = formatsOf(file);
    const rememberedAt = Date.now();
    const outcome = await statuses([file, ...formats].map((each) => strapiUpload(router, each)));
    known.push({ file, route: fails ? undefined : expectedRoute(file), rememberedAt });
    if (fails) {
      expect(outcome, context).toEqual(outcome.map(() => 'rejected'));
      return;
    }
    expect(outcome, context).toEqual(outcome.map(() => 'fulfilled'));
    for (const each of [file, ...formats]) {
      expect(storedRoute(each), context).toBe(expectedRoute(file));
    }
  };

  /** A format whose original this router never saw. */
  const orphan = async (): Promise<void> => {
    const ghost = format(random.pick(FORMAT_KEYS), original());
    await expect(strapiUpload(router, ghost), context).rejects.toThrow(
      /cannot route the image format/,
    );
  };

  /** One more format of an earlier original: follows it while remembered, fails afterwards. */
  const late = async (): Promise<void> => {
    if (known.length === 0) return;
    const target = random.pick(known);
    const file = format(random.pick(FORMAT_KEYS), target.file);
    const remembered = Date.now() < target.rememberedAt + TTL_MS;
    const [outcome] = await statuses([strapiUpload(router, file)]);
    if (target.route !== undefined && remembered) {
      expect(outcome, context).toBe('fulfilled');
      expect(storedRoute(file), context).toBe(target.route);
    } else {
      expect(outcome, context).toBe('rejected');
    }
  };

  /** `strapi import`: formats name their original by `mainHash` and may arrive before it. */
  const restore = async (): Promise<void> => {
    const file = newOriginal();
    const formats = formatsOf(file).map((each) => ({ ...each, mainHash: file.hash }));
    const uploads = random.chance(0.5)
      ? [...formats.map((each) => strapiUpload(router, each)), strapiUpload(router, file)]
      : [strapiUpload(router, file), ...formats.map((each) => strapiUpload(router, each))];
    const rememberedAt = Date.now();
    const outcome = await statuses(uploads);
    known.push({ file, route: expectedRoute(file), rememberedAt });
    expect(outcome, context).toEqual(outcome.map(() => 'fulfilled'));
    for (const each of formats) expect(storedRoute(each), context).toBe(expectedRoute(file));
  };

  /** A replacement keeps the hash and may move to the other route; its formats follow it. */
  const replace = async (): Promise<void> => {
    const routed = known.filter((each) => each.route !== undefined);
    if (routed.length === 0) return;
    const target = random.pick(routed);
    const file = newOriginal();
    file.hash = target.file.hash;
    await strapiReplace(router, file, stored(target.file));
    const thumbnail = format('thumbnail', file);
    await strapiUpload(router, thumbnail);
    Object.assign(target, { file, route: expectedRoute(file), rememberedAt: Date.now() });
    expect(storedRoute(file), context).toBe(expectedRoute(file));
    expect(storedRoute(thumbnail), context).toBe(expectedRoute(file));
  };

  for (let step = 0; step < STEPS; step += 1) {
    switch (random.int(7)) {
      case 0:
        await image(true);
        break;
      case 1:
        await orphan();
        break;
      case 2:
        await late();
        break;
      case 3:
        await restore();
        break;
      case 4:
        await replace();
        break;
      case 5:
        vi.advanceTimersByTime(random.pick([1, 400, 700, 1500]));
        break;
      default:
        await image(false);
    }
  }

  expect(
    tested.filter((file) => !('folderPath' in file)),
    `${context}: files without folderPath that reached a route test`,
  ).toEqual([]);
}

describe('generated upload sequences', () => {
  test(`${String(SEQUENCES)} seeded sequences keep every format with its original`, async () => {
    vi.useFakeTimers();
    vi.stubGlobal('strapi', {
      config: { get: () => BREAKPOINTS },
      log: { error: vi.fn(), info: vi.fn() },
    });
    try {
      for (let seed = 1; seed <= SEQUENCES; seed += 1) await runSequence(seed);
    } finally {
      vi.useRealTimers();
    }
    // About 1.5 s alone, but over vitest's 5 s default when the coverage run shares the machine
    // with the other test projects.
  }, 30_000);

  test('FormatRoutes forgets everything once the TTL and the wait have passed', () => {
    vi.useFakeTimers();
    try {
      for (let seed = 1; seed <= 200; seed += 1) {
        const random = seeded(seed);
        let now = 0;
        const routes = new FormatRoutes(TTL_MS, () => now);
        const pass = (ms: number): void => {
          now += ms;
          vi.advanceTimersByTime(ms);
        };
        for (let step = 0; step < 30; step += 1) {
          const hash = random.pick(['a_1', 'b_2', 'c_d_3', 'e_4']);
          switch (random.int(4)) {
            case 0:
              routes.remember(
                hash,
                random.chance(0.2) ? Promise.reject(new Error('no route')) : Promise.resolve('r'),
              );
              break;
            case 1:
              void routes.waitFor(hash, 'a format');
              break;
            case 2:
              void routes.findByFormatHash(`${random.pick(FORMAT_KEYS)}_${hash}`);
              break;
            default:
              pass(random.pick([1, 500, 2000, FORMAT_WAIT_MS]));
          }
        }
        pass(FORMAT_WAIT_MS + TTL_MS + 1);
        void routes.findByFormatHash('sweep_now');
        expect(routes.size, `seed ${String(seed)}`).toBe(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
