import type { Ext, Mime } from './media';
import type { Hop } from './journey';
import type { StickerMeta } from './meta';
import type { Category } from './category';

// Records carry `updatedAt` and `deletedAt` instead of being removed, so that
// a later sync step can tell other devices what changed.

/** What a cutout removes, run-length coded (see mask-codec.ts). `width` and `height` are the mask's own size. */
export interface StoredMask {
  width: number;
  height: number;
  runs: Uint8Array;
}

/**
 * How a sticker was made from its original, so the edit can be opened and changed later. Core only keeps it;
 * the app decides what `edit` and `refine` hold, and tells pictures from GIFs by `kind`.
 */
export interface Recipe {
  kind: 'picture' | 'gif' | 'still' | 'lottie' | 'video' | 'sound';
  edit: unknown;
  mask?: StoredMask;
  refine?: unknown;
}

export interface Sticker extends StickerMeta {
  id: string;
  name: string;
  hash: string;
  mime: Mime;
  ext: Ext;
  width: number;
  height: number;
  size: number;
  animated: boolean;
  /** Video stickers: whether there is sound, and how long it runs. */
  hasAudio?: boolean;
  durationMs?: number;
  /** Hash of the untouched original file, when this sticker is an edit of one. `hash` is then the edited result. */
  source?: string;
  recipe?: Recipe;
  /** Where it has been: an anonymous, opt-in trail of countries. See journey.ts. Never put into picture files. */
  journey?: Hop[];
  /** Set for an emoticon such as :-) . The picture is a rendering of this text; the text is what gets pasted. */
  text?: string;
  tags: string[];
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  usedAt: number;
  deletedAt: number | null;
  /** Set when sync found this was the same sticker as another: it is deleted, and that one carries on. */
  mergedInto?: string;
}

export interface Collection {
  id: string;
  name: string;
  /** Which kind of thing it holds. Collections from before kinds existed get one from what is in them. */
  kind?: Category;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  /** Set when sync found this was the same collection as another: it is deleted, and that one carries on. */
  mergedInto?: string;
}

export interface Membership {
  collectionId: string;
  stickerId: string;
  /** Place in the collection once it has been put in order by hand. Members without one come after, by `addedAt`. */
  order?: number;
  addedAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export type CollectionSummary = Collection & { count: number };

export type View =
  /** Everything, still and moving. */
  | { type: 'all' }
  /** Still pictures only. */
  | { type: 'stickers' }
  /** Emoticons (text such as :-) ). */
  | { type: 'emoticons' }
  /** Soundbites: short sounds. */
  | { type: 'soundbites' }
  /** What was used most recently, newest first. */
  | { type: 'recent' }
  /** Moving pictures only. */
  | { type: 'gifs' }
  | { type: 'favorites' }
  | { type: 'collection'; id: string };

export interface Query {
  view?: View;
  text?: string;
}

export interface IncomingFile {
  name: string;
  bytes: Uint8Array;
  /** Folder the file came from; becomes a collection of the same name. */
  folder?: string;
}

export interface ImportOptions {
  collectionId?: string;
  /** Do not put new items into the default collection yet; the caller will place them and then call ensureHomes. */
  skipHome?: boolean;
  tags?: string[];
}

export interface ImportReport {
  added: string[];
  existing: string[];
  skipped: { name: string; reason: string }[];
}

export type Undo = () => Promise<void>;
