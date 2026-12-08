import type { Ext, Mime } from './media';

// Records carry `updatedAt` and `deletedAt` instead of being removed, so that
// a later sync step can tell other devices what changed.

export interface Sticker {
  id: string;
  name: string;
  hash: string;
  mime: Mime;
  ext: Ext;
  width: number;
  height: number;
  size: number;
  animated: boolean;
  tags: string[];
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  usedAt: number;
  deletedAt: number | null;
}

export interface Collection {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Membership {
  collectionId: string;
  stickerId: string;
  addedAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export type CollectionSummary = Collection & { count: number };

export type View =
  | { type: 'all' }
  | { type: 'favorites' }
  | { type: 'recent' }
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
  tags?: string[];
}

export interface ImportReport {
  added: string[];
  existing: string[];
  skipped: { name: string; reason: string }[];
}

export type Undo = () => Promise<void>;
