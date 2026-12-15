// Making the pack bundle. Input: the stickers, and for each the file made for every chosen platform (the Export for…
// engine did that). Output: one ZIP with a canonical manifest.json, a folder per platform with its pack files, a poster
// for each sticker, the sticker's own file (so the bundle can be imported again), license.txt and a how-to-import note.
// Pure apart from the two picture helpers passed in.

import { licenseById, MIXED_LICENSE, spdxOf, BUNDLE_SCHEMA, type BundleManifest, type BundleSticker, type Sticker } from '@stickerkit/core';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { safeFileName } from '../platform';
import type { Made } from '../platforms/export';
import type { Platform } from '../platforms/profiles';
import { probe } from '../platforms/probe';
import { splitEven, takes } from './check';
import { GENERIC, howTo } from './guide';

export const DEFAULT_EMOJI = '🙂';

export interface PackItem {
  sticker: Sticker;
  /** The sticker's own file, as it is in the library. */
  file: Uint8Array;
  /** The file made for each platform, by platform id. Missing or without bytes: nothing goes there. */
  made: Map<string, Made>;
}

export interface Pictures {
  /** A still picture of the first frame, small, as PNG. */
  poster(bytes: Uint8Array, mime: string): Promise<Uint8Array>;
  /** The 96 × 96 pack icon. */
  tray(bytes: Uint8Array, mime: string): Promise<Uint8Array>;
}

export interface PackInfo {
  id: string;
  title: string;
  author: string;
  language: string;
  version?: string;
  generator?: string;
  now?: Date;
}

export interface PackResult {
  bytes: Uint8Array;
  manifest: BundleManifest;
  /** One line per thing worth telling the person (packs made, packs skipped). */
  notes: string[];
}

const pad = (n: number, width: number) => String(n).padStart(width, '0');
const fileOf = (index: number, width: number, sticker: Sticker, ext: string) => `${pad(index + 1, width)}-${safeFileName(sticker.name, ext)}`;
const emojiFor = (s: Sticker, max: number) => (s.emoji?.length ? s.emoji : [DEFAULT_EMOJI]).slice(0, max);
const json = (value: unknown) => strToU8(JSON.stringify(value, null, 2) + '\n');

/** The pack's licence: the one every sticker shares, MIXED when they differ, empty when none say. */
export function packLicense(stickers: Sticker[]): string {
  const ids = new Set(stickers.map((s) => s.license ?? ''));
  if (ids.size === 1) return spdxOf([...ids][0]);
  return stickers.some((s) => s.license && s.license !== 'unknown') ? MIXED_LICENSE : '';
}

function licenseText(info: PackInfo, items: PackItem[], license: string, width: number): string {
  const lines = [`${info.title}`, info.author ? `by ${info.author}` : '', '', `Pack licence: ${license === MIXED_LICENSE ? 'mixed, see each sticker below' : license ? `${license}` : 'not said'}`, '', 'Each sticker, with what was entered for it in Sticker Kit. Nothing here is checked: it is only as true as what was typed in.', ''];
  items.forEach(({ sticker }, i) => {
    const l = licenseById(sticker.license);
    const parts = [`${pad(i + 1, width)}  ${sticker.name}`];
    parts.push(sticker.author ? `by ${sticker.author}` : 'author not said');
    parts.push(l && l.id !== 'unknown' ? `${l.label}${l.url ? ` (${l.url})` : ''}` : 'licence not said');
    if (sticker.sourceUrl) parts.push(`from ${sticker.sourceUrl}`);
    lines.push(parts.join(' · '));
  });
  lines.push('', 'Where a licence isn’t said, treat the sticker as all rights reserved and ask its author before sharing.');
  return lines.filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n') + '\n';
}

function readme(info: PackInfo, platforms: Platform[], notes: string[]): string {
  const out = [`${info.title}`, `A sticker pack made with Sticker Kit.`, '', 'What is here', '  manifest.json   everything about the pack, one entry for each sticker', '  license.txt     who made each sticker and under what terms', '  posters/        a still picture of each sticker’s first frame', '  master/         the stickers as they are in your library (Sticker Kit can import this ZIP again)', ...platforms.map((p) => `  ${p.id}/`.padEnd(18) + `files made for ${p.label}`), ''];
  if (notes.length) out.push('Worth knowing', ...notes.map((n) => `  - ${n}`), '');
  out.push('How to use it');
  for (const p of platforms) {
    const how = howTo(p.id);
    out.push('', how?.title ?? p.label, ...(how?.steps ?? [GENERIC]).map((s) => `  - ${s}`));
  }
  return out.join('\n') + '\n';
}

/** Builds the bundle. */
export async function buildPack(info: PackInfo, items: PackItem[], platforms: Platform[], pictures: Pictures): Promise<PackResult> {
  const files: Zippable = {};
  const put = (path: string, bytes: Uint8Array) => {
    files[path] = [bytes, { level: 0 }];
  };
  const notes: string[] = [];
  const width = String(items.length).length < 2 ? 2 : String(items.length).length;
  const stickers = items.map((i) => i.sticker);

  const entries: BundleSticker[] = [];
  const byId = new Map<string, BundleSticker>();
  for (let i = 0; i < items.length; i++) {
    const { sticker, file } = items[i];
    const facts = probe(file);
    const master = `master/${fileOf(i, width, sticker, sticker.ext)}`;
    const poster = `posters/${fileOf(i, width, sticker, 'png')}`;
    put(master, file);
    put(poster, await pictures.poster(file, sticker.mime));
    const entry: BundleSticker = {
      id: sticker.id,
      title: sticker.name,
      description: sticker.alt ?? '',
      tags: [...new Set([...sticker.tags, ...(sticker.autoTags ?? [])])],
      emoji: sticker.emoji ?? [],
      animated: sticker.animated,
      duration_ms: sticker.animated ? Math.round(facts?.durationMs ?? 0) : 0,
      source: sticker.sourceUrl ?? '',
      poster,
      exports: {},
      file: master,
      ...(sticker.author && { author: sticker.author }),
      ...(spdxOf(sticker.license) && { license: spdxOf(sticker.license) }),
      width: sticker.width,
      height: sticker.height,
    };
    entries.push(entry);
    byId.set(sticker.id, entry);
  }

  const index = new Map(items.map((item, i) => [item.sticker.id, i]));
  for (const platform of platforms) {
    const folder = platform.id;
    const usable = items.filter((item) => item.made.get(platform.id)?.bytes);
    const skipped = takes(platform, stickers).length - usable.length;
    const cannot = items.length - takes(platform, stickers).length;
    if (cannot) notes.push(`${platform.label}: ${cannot} left out (not a kind it takes).`);
    if (skipped > 0) notes.push(`${platform.label}: ${skipped} not made or unticked.`);
    const rule = platform.pack;
    const nameOf = (item: PackItem) => fileOf(index.get(item.sticker.id)!, width, item.sticker, item.made.get(platform.id)!.ext);

    if (!rule) {
      for (const item of usable) {
        const path = `${folder}/${nameOf(item)}`;
        put(path, item.made.get(platform.id)!.bytes!);
        byId.get(item.sticker.id)!.exports[platform.id] = path;
      }
    } else {
      const groups = rule.splitMoving
        ? [
            ['still', usable.filter((u) => !u.sticker.animated)],
            ['moving', usable.filter((u) => u.sticker.animated)],
          ]
        : [['', usable]];
      const kinds = groups.filter(([, g]) => g.length).length;
      for (const [kind, group] of groups as [string, PackItem[]][]) {
        if (!group.length) continue;
        const parts = splitEven(group, rule.max);
        for (let n = 0; n < parts.length; n++) {
          const part = parts[n];
          const suffix = [kinds > 1 ? kind : '', parts.length > 1 ? `part-${n + 1}` : ''].filter(Boolean).join('-');
          const dir = suffix ? `${folder}/${suffix}` : folder;
          const title = parts.length > 1 || kinds > 1 ? `${info.title} ${[kinds > 1 ? kind : '', parts.length > 1 ? n + 1 : ''].filter(Boolean).join(' ')}` : info.title;
          for (const item of part) {
            const path = `${dir}/${nameOf(item)}`;
            put(path, item.made.get(platform.id)!.bytes!);
            byId.get(item.sticker.id)!.exports[platform.id] = path;
          }
          if (rule.min && part.length < rule.min) {
            notes.push(`${platform.label}${suffix ? ` ${suffix}` : ''}: only ${part.length} stickers, it needs ${rule.min}. The files are there; no pack file was made.`);
            continue;
          }
          const first = part[0];
          if (platform.id === 'whatsapp') {
            const tray = await pictures.tray(first.file, first.sticker.mime);
            put(`${dir}/tray.png`, tray);
            put(
              `${dir}/contents.json`,
              json({
                android_play_store_link: '',
                ios_app_store_link: '',
                sticker_packs: [
                  {
                    identifier: `${info.id}${suffix ? `-${suffix}` : ''}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100),
                    name: Array.from(title).slice(0, 128).join(''),
                    publisher: info.author.trim() || 'Sticker Kit',
                    tray_image_file: 'tray.png',
                    image_data_version: '1',
                    avoid_cache: false,
                    publisher_email: '',
                    publisher_website: '',
                    privacy_policy_website: '',
                    license_agreement_website: '',
                    animated_sticker_pack: kind === 'moving',
                    stickers: part.map((item) => ({ image_file: nameOf(item), emojis: emojiFor(item.sticker, rule.emojiMax) })),
                  },
                ],
              }),
            );
          } else if (platform.id === 'signal') {
            put(`${dir}/pack.json`, json({ title: Array.from(title).slice(0, 128).join(''), author: info.author, cover: nameOf(first), stickers: part.map((item) => ({ file: nameOf(item), emoji: emojiFor(item.sticker, rule.emojiMax)[0] })) }));
          } else if (platform.id === 'telegram') {
            put(`${dir}/stickers.json`, json({ title: Array.from(title).slice(0, 64).join(''), stickers: part.map((item) => ({ file: nameOf(item), emoji_list: emojiFor(item.sticker, rule.emojiMax) })) }));
          }
        }
      }
    }
    const how = howTo(platform.id);
    put(`${folder}/HOW-TO-IMPORT.txt`, strToU8([how?.title ?? platform.label, '', ...(how?.steps ?? [GENERIC]).map((s) => `- ${s}`), ''].join('\n')));
  }

  const license = packLicense(stickers);
  const manifest: BundleManifest = {
    schema_version: BUNDLE_SCHEMA,
    generator: info.generator ?? 'Sticker Kit',
    id: info.id,
    version: info.version ?? '1.0.0',
    title: info.title,
    author: info.author,
    license,
    language: info.language,
    created: (info.now ?? new Date()).toISOString(),
    platforms: platforms.map((p) => p.id),
    stickers: entries,
    collections: [{ name: info.title, members: entries.map((e) => e.id) }],
  };
  put('manifest.json', json(manifest));
  put('license.txt', strToU8(licenseText(info, items, license, width)));
  put('README.txt', strToU8(readme(info, platforms, notes)));
  return { bytes: zipSync(files), manifest, notes };
}
