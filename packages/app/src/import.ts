import {
  importArchive,
  inspectSound,
  MAX_FILE_BYTES,
  type ImportOptions,
  type ImportReport,
  type Library,
} from '@stickerkit/core';

import { importSpecial, specialKind } from './importSpecial';
import { importSound, isSoundFile } from './sound/add';

export interface Picked {
  file: File;
  folder?: string;
}

export function fromFiles(files: Iterable<File>): Picked[] {
  return Array.from(files, (file) => ({ file, folder: file.webkitRelativePath.split('/').at(-2) }));
}

/** Reads dropped files and folders. Must be called directly from the drop event. */
export function fromDrop(data: DataTransfer): Promise<Picked[]> {
  // The entries are only available until the event handler returns.
  const entries = Array.from(data.items, (item) => item.webkitGetAsEntry?.()).filter((e) => e != null);
  if (entries.length === 0) return Promise.resolve(fromFiles(data.files));
  return readEntries(entries);
}

async function readEntries(entries: FileSystemEntry[], folder?: string): Promise<Picked[]> {
  const picked: Picked[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
      picked.push({ file, folder });
    } else {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // A directory reader returns its contents in batches until it returns none.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (batch.length === 0) break;
        picked.push(...(await readEntries(batch, entry.name)));
      }
    }
  }
  return picked;
}

/** A WebM or MP4 that carries sound and no picture. Only its table of contents is looked at. */
async function onlySound(file: File): Promise<boolean> {
  try {
    return !!inspectSound(new Uint8Array(await file.arrayBuffer()));
  } catch {
    return false;
  }
}

async function isZip(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

export async function importPicked(
  lib: Library,
  picked: Picked[],
  options: ImportOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportReport> {
  const total: ImportReport = { added: [], existing: [], skipped: [] };
  let done = 0;
  for (const { file, folder } of picked) {
    onProgress?.(done++, picked.length);
    try {
      let report: ImportReport;
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      const special = specialKind(file.name, head);
      // A WebM or MP4 may be only sound; that is a soundbite, not a video sticker.
      const sound = isSoundFile(file) || (/\.(webm|mp4|m4a)$/i.test(file.name) && file.size <= MAX_FILE_BYTES && (await onlySound(file)));
      if (sound) {
        report = file.size > MAX_FILE_BYTES
          ? { added: [], existing: [], skipped: [{ name: file.name, reason: 'Larger than 25 MB' }] }
          : await importSound(lib, { name: file.name, folder, bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || 'audio/mpeg' }, options);
      } else if (special) {
        report = file.size > MAX_FILE_BYTES
          ? { added: [], existing: [], skipped: [{ name: file.name, reason: 'Larger than 25 MB' }] }
          : await importSpecial(lib, { name: file.name, folder, bytes: new Uint8Array(await file.arrayBuffer()) }, special, options);
      } else if (await isZip(file)) {
        report = await importArchive(lib, new Uint8Array(await file.arrayBuffer()), options);
      } else if (file.size > MAX_FILE_BYTES) {
        // Checked here so an enormous file is never read into memory.
        report = { added: [], existing: [], skipped: [{ name: file.name, reason: 'Larger than 25 MB' }] };
      } else {
        const bytes = new Uint8Array(await file.arrayBuffer());
        report = await lib.add([{ name: file.name, folder, bytes }], options);
      }
      total.added.push(...report.added);
      total.existing.push(...report.existing);
      total.skipped.push(...report.skipped);
    } catch (error) {
      total.skipped.push({ name: file.name, reason: (error as Error).message });
    }
  }
  return total;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function summarize({ added, existing, skipped }: ImportReport, moving = 0, sounds = 0): string {
  const parts: string[] = [];
  if (added.length) {
    const stills = added.length - moving - sounds;
    const kinds = [stills > 0 && plural(stills, 'sticker'), moving > 0 && plural(moving, 'GIF'), sounds > 0 && plural(sounds, 'soundbite')].filter(Boolean);
    parts.push(`Added ${kinds.join(' and ')}.`);
  }
  if (existing.length) parts.push(`${plural(existing.length, 'sticker')} already in your library.`);
  if (skipped.length) {
    const [first] = skipped;
    const more = skipped.length > 1 ? ` and ${skipped.length - 1} more` : '';
    parts.push(`Skipped ${first.name}${more}: ${first.reason}.`.replace(/\.\.$/, '.'));
  }
  return parts.join(' ') || 'No files found to add.';
}
