import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { exportBackup, LICENSES, parseEmoji, type Library, type Sticker, type Undo, type View } from '@stickerkit/core';
import { AboutDialog } from './components/AboutDialog';
import { SyncDialog } from './components/SyncDialog';
import { CollectionStyleSheet } from './components/CollectionStyleSheet';
import { CollectionsOverview } from './components/CollectionsOverview';
import { Dialog } from './components/Dialog';
import { WhatsAppNotice, WhatsAppSheet } from './components/WhatsAppSheet';
import { Editor } from './components/Editor';
import { GifEditor } from './components/GifEditor';
import { VideoEditor } from './components/VideoEditor';
import { Icon, StickerMark, type IconName } from './components/Icon';
import { Inspector } from './components/Inspector';
import { ExportSheet } from './components/ExportSheet';
import { ShrinkSheet } from './components/ShrinkSheet';
import { Sheet } from './components/Sheet';
import { DRAG_TYPE, Tile } from './components/Tile';
import { VIEW_MODES, VIEW_MODE_INFO, densityClass, type ViewMode } from './viewMode';
import { MOVES, nextTile, type Move } from './gridKeys';
import { useReorder } from './components/useReorder';
import { usePersistent } from './hooks';
import { buildPack, emitPackOpened, packOpenedDetail, type Pack, type PackSource } from './packs/opening';
import { getPackOpening, outgoing, useMotionSetting, usePreviewSetting, useShuffle } from './settings';
import { previewCapacity } from './collectionPreview';
import { qualityOf } from './compress/qaClient';
import { useTheme } from './useTheme';
import { AppearanceSheet } from './components/AppearanceSheet';
import { fromDrop, fromFiles, importPicked, summarize, type Picked } from './import';
import {
  failureMessage,
  reason,
  safeFileName,
  type IncomingProblem,
  type Platform,
  type SendAction,
  type StickerFile,
} from './platform';
import { describeStill, makeStill } from './still';
import { useUpdates } from './updates';
import { emitJourney } from './journey/events';
import { exportToShare, startTrails } from './journey/track';
import { useBadgeWatcher } from './journey/watch';
import type { JourneyTab } from './components/JourneyScreen';

const JourneyScreen = lazy(() => import('./components/JourneyScreen'));

interface Toast {
  key: number;
  message: string;
  undo?: Undo;
  action?: { label: string; run(): void };
}

// Loaded only the first time a pack is opened, so the animation costs nothing until then.
const PackOpening = lazy(() => import('./components/PackOpening'));

type OpenDialog = 'whatsapp' | 'new-collection' | 'rename-collection' | 'merge' | 'add-to' | 'about' | 'sync' | 'share' | 'send' | 'receive' | 'appearance' | 'shrink' | 'convert' | 'describe' | null;

/** Everything the app can show: a list of stickers, or the folders that hold them. */
type Screen = View | { type: 'collections' } | { type: 'journey' };

const ACCEPT = 'image/png,image/apng,image/jpeg,image/gif,image/webp,.zip,application/zip,video/webm,.webm,video/mp4,.mp4,.m4v,image/svg+xml,.svg,.tgs,.lottie,.json,application/json';
const TABS: { screen: Screen; label: string; icon: IconName }[] = [
  { screen: { type: 'stickers' }, label: 'Stickers', icon: 'stickers' },
  { screen: { type: 'gifs' }, label: 'GIFs', icon: 'gif' },
  { screen: { type: 'favorites' }, label: 'Favourites', icon: 'heart' },
  { screen: { type: 'collections' }, label: 'Collections', icon: 'collections' },
  { screen: { type: 'journey' }, label: 'Journey', icon: 'globe' },
];

const EMPTY_HINTS: Record<Screen['type'], string> = {
  all: 'Add files, folders or a ZIP. You can also paste, or drop them anywhere here.',
  stickers: 'Add pictures, files, folders or a ZIP. You can also paste, or drop them anywhere here.',
  gifs: 'Add GIFs or other moving pictures. You can also share one to Sticker Kit from another app.',
  favorites: 'Open a sticker or GIF and press the heart to keep it here.',
  collection: 'Add files while this collection is open, or pick stickers with Select and add them here.',
  collections: 'Collections group your stickers, like folders. Make one to start.',
  journey: '',
};

/** The tab a screen belongs to. A collection is inside the Collections tab. */
const tabOf = (screen: Screen): Screen['type'] => (screen.type === 'collection' ? 'collections' : screen.type);

export function App({ lib, platform }: { lib: Library; platform: Platform }) {
  const [view, setView] = useState<Screen>({ type: 'stickers' });
  const [journeyTab, setJourneyTab] = useState<JourneyTab>('globe');
  const [text, setText] = useState('');
  const query = useDeferredValue(text);
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  /** Stickers being exported to platforms, when that sheet is open. */
  const [exportIds, setExportIds] = useState<string[] | null>(null);
  // Set when the export comes from a collection, so the pack is named after it.
  const [exportPack, setExportPack] = useState<string | undefined>();
  const [sendIds, setSendIds] = useState<string[]>([]);
  const [opening, setOpening] = useState<{ pack: Pack; preview: boolean } | null>(null);
  const [menu, setMenu] = useState(false);
  const [options, setOptions] = useState(false);
  const [styling, setStyling] = useState(false);
  const [reordering, setReordering] = useState(false);
  // The one sticker the Tab key stops at; the arrow keys go from there.
  const [rover, setRover] = useState<string | null>(null);
  const [layout, setLayout] = usePersistent<ViewMode>('sticker-kit.layout', 'grid', VIEW_MODES);
  const [themeChoice, changeTheme] = useTheme();
  // The "reduce motion" choice is read by the stylesheet from the page itself.
  const [motionSetting] = useMotionSetting();
  useEffect(() => {
    document.documentElement.dataset.motion = motionSetting;
  }, [motionSetting]);
  // Moving pictures on the GIFs page play on their own, or only when pointed at.
  const [gifLive, setGifLive] = usePersistent<'on' | 'off'>('sticker-kit.gif-live', 'off', ['on', 'off']);
  const [editId, setEditId] = useState<string | null>(null);
  // Set when the editor was opened from the "Cut out" offer after adding a picture.
  const [fromAdd, setFromAdd] = useState(false);
  const editorBack = useRef<(() => void) | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [progress, setProgress] = useState('');
  const [dropping, setDropping] = useState(false);
  const updates = useUpdates(platform);
  const searchRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState(false);
  // On a phone or tablet, Add asks where the picture comes from (camera, photos or files). With a mouse it opens the file picker.
  const openAdd = () => {
    if (matchMedia('(pointer: coarse)').matches) setAdding(true);
    else filesRef.current?.click();
  };

  const collections = useLiveQuery(() => lib.collections(), [lib]) ?? [];
  // A moving picture opens in the GIF editor; stills (and GIFs already made still) open in the sticker editor.
  // Decided once, when the editor opens, so saving a GIF as a still does not swap the screen under the person.
  const [editorKind, setEditorKind] = useState<{ id: string; gif: boolean; video: boolean }>();
  useEffect(() => {
    if (!editId) return;
    let live = true;
    void lib.db.stickers.get(editId).then((record) => live && setEditorKind({ id: editId, gif: !!record?.animated, video: !!record?.mime.startsWith('video/') }));
    return () => {
      live = false;
    };
  }, [lib, editId]);
  const editingGif = editId && editorKind?.id === editId ? editorKind.gif && !editorKind.video : undefined;
  const editingVideo = !!editId && editorKind?.id === editId && editorKind.video;
  const stickers = useLiveQuery(
    () => (view.type === 'collections' || view.type === 'journey' ? Promise.resolve([] as Sticker[]) : lib.list({ view, text: query })),
    [lib, view, query],
  );
  const [preview] = usePreviewSetting();
  const [shuffle] = useShuffle();
  const covers = useLiveQuery(() => lib.covers(previewCapacity(preview)), [lib, preview]);
  const total = useLiveQuery(async () => (await lib.list()).length, [lib]);
  const collection = view.type === 'collection' ? collections.find((c) => c.id === view.id) : undefined;
  // The whole collection, whatever is typed in the search box, for restyling it as one.
  const collectionStickers = useLiveQuery(
    () => (view.type === 'collection' ? lib.list({ view }) : Promise.resolve([] as Sticker[])),
    [lib, view],
  );

  const notify = useCallback((message: string, undo?: Undo, action?: Toast['action']) => {
    setToast({ key: Date.now(), message, undo, action });
  }, []);

  // Counts what happens for the Journey tab and says when a badge is earned. Hops are only added when journeys are on.
  useBadgeWatcher(
    lib,
    useCallback(
      (message: string) =>
        notify(message, undefined, {
          label: 'View',
          run: () => {
            setJourneyTab('badges');
            setView({ type: 'journey' });
          },
        }),
      [notify],
    ),
    total,
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo || toast.action ? 10_000 : 5_000);
    return () => clearTimeout(timer);
  }, [toast]);

  const show = (next: Screen) => {
    setView(next);
    setOpenId(null);
    setSelected(null);
    setReordering(false);
    setOptions(false);
  };

  const warnAboutFlashing = useCallback(
    async (candidates: Sticker[]) => {
      const flagged: string[] = [];
      for (const sticker of candidates) {
        const file = await lib.file(sticker.id);
        if (!file) continue;
        const quality = await qualityOf(file.bytes);
        if (quality?.flash.risky) flagged.push(sticker.name);
      }
      if (flagged.length) {
        notify(`${flagged.length === 1 ? `“${flagged[0]}” flashes` : `${flagged.length} stickers flash`} quickly, which can bother people who are sensitive to flashing. They were added; you may want to slow ${flagged.length === 1 ? 'it' : 'them'} down.`);
      }
    },
    [lib, notify],
  );

  /** New stickers have arrived from someone: open them as a pack, or just announce them when opening is turned off. */
  const receivePack = useCallback(
    async (ids: string[], source: Exclude<PackSource, 'preview'>, ownedIds: string[] = []) => {
      const live = async (list: string[]) => (await Promise.all(list.map((id) => lib.db.stickers.get(id)))).filter((s): s is Sticker => !!s && s.deletedAt === null && !s.mergedInto);
      const found = await live(ids);
      // Pictures that were already here are merged in, not dealt again. They still show in the summary as "already had".
      const owned = (await live([...new Set(ownedIds)])).filter((s) => !found.some((f) => f.id === s.id));
      if (!found.length && !owned.length) return;
      const pack = buildPack(found, source, owned);
      if (getPackOpening() === 'off') emitPackOpened(packOpenedDetail(pack, false));
      else setOpening({ pack, preview: false });
    },
    [lib],
  );

  const previewPack = useCallback(
    async (collectionIds: string[]) => {
      const lists = await Promise.all(collectionIds.map((id) => lib.list({ view: { type: 'collection', id } })));
      const seen = new Set<string>();
      const stickers = lists.flat().filter((s) => !seen.has(s.id) && !!seen.add(s.id));
      if (stickers.length) setOpening({ pack: buildPack(stickers, 'preview'), preview: true });
    },
    [lib],
  );

  const addPicked = useCallback(
    async (picked: Picked[], collectionId?: string, unreadable: IncomingProblem[] = []) => {
      const options = { ...(collectionId && { collectionId }) };
      const report = await importPicked(lib, picked, options, (done, count) =>
        setProgress(count > 1 ? `Adding ${done + 1} of ${count}` : 'Adding'),
      );
      report.skipped.push(...unreadable);
      setProgress('');
      // A pack file someone shared arrives as a pack to open. A single picture just gets added.
      if ((report.added.length || report.existing.length) && picked.some(({ file }) => /\.zip$/i.test(file.name) || file.type === 'application/zip')) void receivePack(report.added, 'bundle', report.existing);
      // Journeys: new stickers start their trail here (only when turned on), and the badges hear about it.
      void startTrails(lib, report.added).catch(() => undefined);
      emitJourney({ type: 'added', count: report.added.length });
      // A new still picture can be cut out straight away. It is an offer on the message, never a question in the way.
      const records = (await Promise.all(report.added.map((id) => lib.db.stickers.get(id)))).filter((s): s is Sticker => !!s);
      const moving = records.filter((s) => s.animated).length;
      const first = records[0];
      notify(
        summarize(report, moving),
        undefined,
        first && !first.animated
          ? {
              label: 'Cut out',
              run: () => {
                setFromAdd(true);
                setEditId(first.id);
              },
            }
          : undefined,
      );
      // Quickly flashing pictures get a warning, never a block. Looked at after the message is up, in a worker.
      if (moving) void warnAboutFlashing(records.filter((s) => s.animated).slice(0, 12));
      // Show where they went: GIFs have their own tab. Files added inside a collection stay in that collection.
      if (!collectionId && records.length && (moving === 0 || moving === records.length)) {
        setView({ type: moving === 0 ? 'stickers' : 'gifs' });
        setReordering(false);
      }
      // Ask the browser not to clear the library when the disk runs low.
      if (report.added.length) void navigator.storage?.persist?.();
    },
    [lib, notify, warnAboutFlashing],
  );

  // Files dropped or picked while a collection is open go into that collection.
  const add = useCallback(
    (picked: Picked[]) => addPicked(picked, view.type === 'collection' ? view.id : undefined),
    [addPicked, view],
  );

  // Files other apps send in. They always land in the library itself, and the grid shows them.
  const addPickedRef = useRef(addPicked);
  useEffect(() => {
    addPickedRef.current = addPicked;
  }, [addPicked]);
  useEffect(
    () =>
      platform.onIncoming?.((files, skipped) => {
        setText('');
        setOpenId(null);
        setSelected(null);
        setReordering(false);
        void addPickedRef.current(fromFiles(files), undefined, skipped);
      }),
    [platform],
  );

  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      const named = files.map((file) =>
        /^image\.\w+$/.test(file.name)
          ? new File([file], file.name.replace('image', 'Pasted sticker'), { type: file.type })
          : file,
      );
      void add(fromFiles(named));
    };
    // Dragging one of our own stickers out must not count as adding it again.
    const incoming = (e: DragEvent) =>
      e.dataTransfer?.types.includes('Files') && !e.dataTransfer.types.includes(DRAG_TYPE);
    const over = (event: DragEvent) => {
      if (!incoming(event)) return;
      event.preventDefault();
      setDropping(true);
    };
    const leave = (event: DragEvent) => event.relatedTarget === null && setDropping(false);
    const drop = (event: DragEvent) => {
      setDropping(false);
      if (!incoming(event)) return;
      event.preventDefault();
      void fromDrop(event.dataTransfer!).then(add);
    };
    window.addEventListener('paste', paste);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('paste', paste);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [add]);

  // Closes the top-most layer. Used by Escape and the Android back button.
  const back = useCallback(() => {
    if (editId) {
      if (editorBack.current) editorBack.current();
      else setEditId(null);
    } else if (dialog) setDialog(null);
    else if (styling) setStyling(false);
    else if (options) setOptions(false);
    else if (menu) setMenu(false);
    else if (openId) setOpenId(null);
    else if (selected) setSelected(null);
    else if (reordering) setReordering(false);
    else if (view.type === 'collection') setView({ type: 'collections' });
    else if (view.type !== 'stickers') setView({ type: 'stickers' });
    else return false;
    return true;
  }, [dialog, editId, menu, openId, options, reordering, selected, styling, view]);

  useEffect(() => platform.onBack?.(back), [platform, back]);

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const typing = (event.target as HTMLElement).closest('input, textarea, dialog');
      if (event.key === '/' && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === 'Escape' && !dialog && !typing && !editId && !menu && !options && !styling) back();
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [back, dialog]);

  const send = async (id: string, file: StickerFile, action: SendAction) => {
    try {
      const message = await platform.run(action, file);
      if (message === null) return;
      notify(message);
      emitJourney({ type: 'shared', count: 1 });
      await lib.markUsed(id);
    } catch (error) {
      notify(failureMessage(action, error, platform.actions(file)));
    }
  };

  const stickerFile = async (sticker: Sticker): Promise<StickerFile | null> => {
    const stored = await lib.file(sticker.id);
    if (!stored) return null;
    const { name, mime, animated, ext } = sticker;
    return { name, mime, animated, fileName: safeFileName(name, ext), bytes: outgoing(stored.bytes, sticker) };
  };

  const quickSend = async (sticker: Sticker) => {
    const file = await stickerFile(sticker);
    if (file) await send(sticker.id, file, platform.actions(sticker)[0]);
  };

  // Holding a sticker copies it, so it can be pasted straight into a chat.
  const quickCopy = async (sticker: Sticker) => {
    const file = await stickerFile(sticker);
    if (!file) return;
    const action = platform.actions(sticker).find((a) => a === 'copy' || a === 'copyFile');
    if (!action) {
      notify('A browser can’t copy a moving picture. Open it to share it or save the file.');
      return;
    }
    await send(sticker.id, file, action);
  };

  // Asks the library again: the grid may not have caught up with what was just typed.
  const sendFirstMatch = async (typed: string) => {
    if (view.type === 'collections' || view.type === 'journey') return;
    const [first] = await lib.list({ view, text: typed });
    if (first) await quickSend(first);
  };

  const dragOut = async (sticker: Sticker) => {
    const file = await stickerFile(sticker);
    try {
      if (file && (await platform.startDrag!(file))) await lib.markUsed(sticker.id);
    } catch (error) {
      notify(`Couldn’t drag it out: ${reason(error)}. Try “Copy file”.`);
    }
  };

  /** Turns the moving ones among these stickers into still ones. */
  const stillify = async (ids: string[]) => {
    setProgress('Making still');
    try {
      const report = await makeStill(lib, ids, (done, count) => setProgress(count > 1 ? `Making still ${Math.min(done + 1, count)} of ${count}` : 'Making still'));
      setSelected(null);
      notify(describeStill(report), report.changed ? report.undo : undefined);
    } catch (error) {
      notify(`Couldn’t make them still: ${reason(error)}.`);
    } finally {
      setProgress('');
    }
  };

  const remove = async (ids: string[]) => {
    const undo = await lib.remove(ids);
    setOpenId(null);
    setSelected(null);
    notify(ids.length === 1 ? 'Deleted 1 sticker.' : `Deleted ${ids.length} stickers.`, undo);
  };

  const backUp = async () => {
    setProgress('Backing up');
    try {
      const date = new Date().toISOString().slice(0, 10);
      const message = await platform.saveFile(
        `sticker-kit-backup-${date}.zip`,
        await exportBackup(lib),
        'application/zip',
      );
      if (message) notify(message);
    } catch (error) {
      notify(`Couldn’t back up: ${reason(error)}.`);
    } finally {
      setProgress('');
    }
  };

  const shareCollections = async (ids: string[]) => {
    setProgress('Preparing');
    try {
      const names = collections.filter((c) => ids.includes(c.id)).map((c) => c.name);
      const label = names.length === 1 ? names[0].replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'collection' : 'collections';
      const message = await platform.saveFile(`sticker-kit-${label}.zip`, await exportToShare(lib, ids), 'application/zip');
      if (message) notify(message);
    } catch (error) {
      notify(`Couldn’t export: ${reason(error)}.`);
    } finally {
      setProgress('');
    }
  };

  /** Opens Export for… with a collection's stickers (or those of several), as a pack. */
  const exportPackOf = async (ids: string[]) => {
    const chosenCollections = collections.filter((c) => ids.includes(c.id));
    const members = new Set<string>();
    for (const c of chosenCollections) for (const s of await lib.list({ view: { type: 'collection', id: c.id } })) members.add(s.id);
    if (!members.size) {
      notify('Those collections are empty.');
      return;
    }
    setExportPack(chosenCollections.length === 1 ? chosenCollections[0].name : 'Sticker pack');
    setExportIds([...members]);
  };

  const press = (sticker: Sticker) => {
    if (!selected) {
      setOpenId(sticker.id);
      return;
    }
    const next = new Set(selected);
    if (!next.delete(sticker.id)) next.add(sticker.id);
    setSelected(next);
  };

  const title =
    view.type === 'collection' ? (collection?.name ?? 'Collection') : (TABS.find((tab) => tab.screen.type === view.type)?.label ?? 'Stickers');
  const folderMode = view.type === 'collections';
  const journeyMode = view.type === 'journey';
  const shownCollections = useMemo(
    () => collections.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase())),
    [collections, query],
  );
  const canReorder = view.type === 'collection' && !query.trim() && (stickers?.length ?? 0) > 1;
  const ids = useMemo(() => stickers?.map((sticker) => sticker.id) ?? [], [stickers]);
  const sorter = useReorder(ids, reordering && canReorder, async (order) => {
    if (view.type !== 'collection') return;
    const undo = await lib.reorderCollection(view.id, order);
    notify('Order saved.', undo);
  });
  const byId = useMemo(() => new Map((stickers ?? []).map((sticker) => [sticker.id, sticker])), [stickers]);
  const shown = reordering && canReorder ? sorter.order.flatMap((id) => byId.get(id) ?? []) : (stickers ?? []);
  const chosen = selected ? [...selected] : [];
  const isMovingPicture = (s?: Sticker) => !!s?.animated && !s.mime.startsWith('video/');
  const movingChosen = chosen.filter((id) => isMovingPicture(stickers?.find((s) => s.id === id)));
  const movingInCollection = (collectionStickers ?? []).filter(isMovingPicture).map((s) => s.id);
  const canPickFolders = matchMedia('(pointer: fine)').matches;
  const pending = updates.pending;
  const hasStickers = (stickers?.length ?? 0) > 0;
  const activeTab = tabOf(view);

  return (
    <div className={[openId && 'inspecting', (menu || options || styling) && 'sheeting', 'app'].filter(Boolean).join(' ')}>
      <nav className="sidebar" aria-label="Library">
        <h1 className="wordmark">Sticker Kit</h1>
        <ul>
          {TABS.filter((tab) => tab.screen.type !== 'collections').map(({ screen, label, icon }) => (
            <li key={screen.type}>
              <button type="button" aria-current={view.type === screen.type || undefined} onClick={() => show(screen)}>
                <Icon name={icon} />
                <span className="label">{label}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="sidebar-heading">
          <h2>
            <button type="button" aria-current={view.type === 'collections' || undefined} onClick={() => show({ type: 'collections' })}>
              Collections
            </button>
          </h2>
          <button type="button" className="icon-button" aria-label="New collection" onClick={() => setDialog('new-collection')}>
            <Icon name="plus" />
          </button>
        </div>
        <ul>
          {collections.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-current={collection?.id === item.id || undefined}
                onClick={() => show({ type: 'collection', id: item.id })}
              >
                <Icon name="folder" />
                <span className="label">{item.name}</span>
                <span className="count">{item.count}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      {selected ? (
        <header className="topbar selecting" role="toolbar" aria-label="Selected stickers">
          <button type="button" className="icon-button" aria-label="Done selecting" onClick={() => setSelected(null)}>
            <Icon name="close" />
          </button>
          <strong className="selection-count">
            <span className="sr-only">{selected.size} selected</span>
            <span aria-hidden="true">
              {selected.size}
              <span className="wide-only"> selected</span>
            </span>
          </strong>
          <div className="selection-actions">
            <button
              type="button"
              className="icon-button"
              aria-label="Add to collection"
              title="Add to collection"
              disabled={!selected.size}
              onClick={() => setDialog('add-to')}
            >
              <Icon name="folderPlus" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Export for platforms"
              title="Export for WhatsApp, Signal, Discord and more"
              disabled={!selected.size}
              onClick={() => setExportIds(chosen)}
            >
              <Icon name="share" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Add tags and details"
              title="Tags, emoji, creator and licence for all selected"
              disabled={!selected.size}
              onClick={() => setDialog('describe')}
            >
              <Icon name="tag" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Make smaller"
              title="Make smaller (fit a file size)"
              disabled={!selected.size}
              onClick={() => setDialog('shrink')}
            >
              <Icon name="shrink" />
            </button>
            {movingChosen.length > 0 && (
              <button
                type="button"
                className="icon-button"
                aria-label="Convert format"
                title="Convert moving ones: WebP, GIF, APNG"
                onClick={() => setDialog('convert')}
              >
                <Icon name="refresh" />
              </button>
            )}
            {movingChosen.length > 0 && (
              <button
                type="button"
                className="icon-button"
                aria-label="Make still"
                title="Make the moving ones still"
                onClick={() => void stillify(movingChosen)}
              >
                <Icon name="still" />
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label="Favourite"
              title="Favourite"
              disabled={!selected.size}
              onClick={async () => {
                await lib.setFavorite(chosen, true);
                notify('Added to favourites.');
                setSelected(null);
              }}
            >
              <Icon name="heart" />
            </button>
            {collection && (
              <button
                type="button"
                className="icon-button"
                aria-label="Remove from collection"
                title="Remove from collection"
                disabled={!selected.size}
                onClick={async () => {
                  const undo = await lib.removeFromCollection(collection.id, chosen);
                  setSelected(null);
                  notify(`Removed from “${collection.name}”.`, undo);
                }}
              >
                <Icon name="folderMinus" />
              </button>
            )}
            <button
              type="button"
              className="icon-button danger"
              aria-label="Delete"
              title="Delete"
              disabled={!selected.size}
              onClick={() => void remove(chosen)}
            >
              <Icon name="trash" />
            </button>
          </div>
        </header>
      ) : (
        <header className="topbar">
          {journeyMode ? (
            <div className="topbar-fill" />
          ) : (
          <label className="search">
            <Icon name="search" />
            <input
              ref={searchRef}
              type="search"
              placeholder={folderMode ? 'Search collections' : 'Search stickers'}
              aria-label={folderMode ? 'Search collections' : 'Search stickers'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Type, press Enter, done: sends the first match.
                if (e.key === 'Enter') void sendFirstMatch(e.currentTarget.value);
                if (e.key === 'Escape') setText('');
              }}
            />
          </label>
          )}
          <button type="button" className="button primary add" aria-label="Add" onClick={openAdd}>
            <Icon name="plus" />
            <span>Add</span>
          </button>
          <button
            type="button"
            className="icon-button more"
            aria-label={pending ? 'More, update available' : 'More'}
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            <Icon name="more" />
            {pending && <span className="dot" />}
          </button>
        </header>
      )}

      {menu && (
        <Sheet label="More" kind="menu" closeOnPress onClose={() => setMenu(false)}>
          {canPickFolders && (
            <button type="button" onClick={() => folderRef.current?.click()}>
              <Icon name="folder" />
              Add a folder
            </button>
          )}
          <button type="button" onClick={() => setDialog('new-collection')}>
            <Icon name="folderPlus" />
            New collection
          </button>
          <hr />
          <button type="button" onClick={() => void backUp()}>
            <Icon name="download" />
            Back up library
          </button>
          <button type="button" onClick={() => filesRef.current?.click()}>
            <Icon name="upload" />
            Import a backup or collections
          </button>
          {collections.length > 0 && (
            <button type="button" onClick={() => setDialog('share')}>
              <Icon name="upload" />
              Share collections
            </button>
          )}
          <button type="button" onClick={() => setDialog('receive')}>
            <Icon name="download" />
            Receive collections
          </button>
          <button type="button" onClick={() => setDialog('sync')}>
            <Icon name="refresh" />
            Sync with another device
          </button>
          <hr />
          <button type="button" onClick={() => setDialog('appearance')}>
            <Icon name="palette" />
            Appearance and privacy
          </button>
          <button type="button" onClick={() => setDialog('about')}>
            <Icon name="info" />
            About and updates
            {pending && <span className="dot inline" />}
          </button>
        </Sheet>
      )}

      {dialog === 'whatsapp' && collection && platform.whatsapp && (
        <WhatsAppSheet lib={lib} wa={platform.whatsapp} collection={collection} notify={notify} onClose={() => setDialog(null)} />
      )}

      {options && collection && (
        <Sheet label="Collection options" kind="menu" closeOnPress onClose={() => setOptions(false)}>
          <button type="button" onClick={() => setStyling(true)}>
            <Icon name="edit" />
            Outline for all stickers
          </button>
          <button type="button" onClick={() => setDialog('rename-collection')}>
            <Icon name="edit" />
            Rename
          </button>
          {movingInCollection.length > 0 && (
            <button type="button" onClick={() => void stillify(movingInCollection)}>
              <Icon name="still" />
              Make {movingInCollection.length === 1 ? '1 moving sticker' : `${movingInCollection.length} moving stickers`} still
            </button>
          )}
          <button type="button" onClick={() => void shareCollections([collection.id])}>
            <Icon name="download" />
            Share as a ZIP
          </button>
          <button type="button" onClick={() => void exportPackOf([collection.id])}>
            <Icon name="share" />
            Export for apps…
          </button>
          {collections.length > 1 && (
            <button type="button" onClick={() => setDialog('merge')}>
              <Icon name="folderPlus" />
              Merge other collections in
            </button>
          )}
          <hr />
          <button
            type="button"
            onClick={async () => {
              const undo = await lib.removeCollection(collection.id);
              show({ type: 'collections' });
              notify(`Deleted the collection “${collection.name}”. Its stickers are still in your library.`, undo);
            }}
          >
            <Icon name="trash" />
            Delete collection
          </button>
        </Sheet>
      )}

      {styling && collection && (
        <CollectionStyleSheet
          lib={lib}
          collectionName={collection.name}
          stickers={collectionStickers ?? []}
          onClose={() => setStyling(false)}
          onDone={(message, undo) => {
            setStyling(false);
            notify(message, undo);
          }}
        />
      )}

      {viewing && (
        <Sheet label="View" kind="menu" closeOnPress onClose={() => setViewing(false)}>
          {VIEW_MODES.map((mode) => (
            <button key={mode} type="button" role="menuitemradio" aria-checked={layout === mode} onClick={() => setLayout(mode)}>
              <Icon name={layout === mode ? 'check' : VIEW_MODE_INFO[mode].icon} />
              <span>
                {VIEW_MODE_INFO[mode].label} <small className="muted">{VIEW_MODE_INFO[mode].hint}</small>
              </span>
            </button>
          ))}
        </Sheet>
      )}

      {adding && (
        <Sheet label="Add" kind="menu" closeOnPress onClose={() => setAdding(false)}>
          <button type="button" onClick={() => cameraRef.current?.click()}>
            <Icon name="camera" />
            Take a photo
          </button>
          <button type="button" onClick={() => photosRef.current?.click()}>
            <Icon name="still" />
            Choose from photos
          </button>
          <button type="button" onClick={() => filesRef.current?.click()}>
            <Icon name="folder" />
            Choose files or a ZIP
          </button>
        </Sheet>
      )}

      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-testid="camera"
        onChange={(e) => {
          const picked = fromFiles(e.target.files ?? []);
          e.target.value = '';
          if (picked.length) void add(picked);
        }}
      />
      <input
        ref={photosRef}
        type="file"
        multiple
        accept="image/*,video/mp4,video/webm"
        hidden
        data-testid="photos"
        onChange={(e) => {
          const picked = fromFiles(e.target.files ?? []);
          e.target.value = '';
          if (picked.length) void add(picked);
        }}
      />
      <input
        ref={filesRef}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        data-testid="files"
        onChange={(e) => {
          const picked = fromFiles(e.target.files ?? []);
          e.target.value = '';
          if (picked.length) void add(picked);
        }}
      />
      <input
        ref={(node) => {
          folderRef.current = node;
          node?.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const picked = fromFiles(e.target.files ?? []).filter((p) => !p.file.name.startsWith('.'));
          e.target.value = '';
          if (picked.length) void add(picked);
        }}
      />

      <main className="main">
        {pending && (
          <section className="notice" aria-label="Update available">
            <span className="grow">Version {pending.version} is out.</span>
            <button type="button" className="button quiet" onClick={updates.dismiss}>
              Later
            </button>
            <button type="button" className="button" onClick={() => setDialog('about')}>
              What’s new
            </button>
          </section>
        )}

        {collection && platform.whatsapp && <WhatsAppNotice lib={lib} wa={platform.whatsapp} collection={collection} notify={notify} />}

        <div className="view-header">
          <h2>{title}</h2>
          <div className="row">
            {collection && platform.whatsapp && (
              <button type="button" className="button quiet" onClick={() => setDialog('whatsapp')}>
                WhatsApp
              </button>
            )}
            {view.type === 'gifs' && hasStickers && (
              <button
                type="button"
                className="button quiet live-toggle"
                aria-pressed={gifLive === 'on'}
                title="Play every GIF in the list"
                onClick={() => setGifLive(gifLive === 'on' ? 'off' : 'on')}
              >
                <Icon name="gif" />
                <span>Live</span>
              </button>
            )}
            {canReorder && !selected && (
              <button type="button" className="button quiet" aria-pressed={reordering} onClick={() => setReordering(!reordering)}>
                <Icon name="grip" />
                <span>{reordering ? 'Done' : 'Reorder'}</span>
              </button>
            )}
            {hasStickers && !selected && !reordering && !folderMode && (
              <button
                type="button"
                className="button quiet"
                onClick={() => {
                  setOpenId(null);
                  setSelected(new Set());
                }}
              >
                Select
              </button>
            )}
            {folderMode && (
              <button type="button" className="button quiet" onClick={() => setDialog('new-collection')}>
                <Icon name="folderPlus" />
                <span>New</span>
              </button>
            )}
            {(folderMode ? collections.length > 0 : hasStickers) && (
              <button
                type="button"
                className="icon-button"
                aria-label={`View: ${VIEW_MODE_INFO[layout].label}. Change`}
                title="Change how many fit on screen"
                aria-expanded={viewing}
                onClick={() => setViewing(true)}
              >
                <Icon name={VIEW_MODE_INFO[layout].icon} />
              </button>
            )}
            {collection && (
              <button type="button" className="icon-button" aria-label="Collection options" title="Collection options" onClick={() => setOptions(true)}>
                <Icon name="more" />
              </button>
            )}
          </div>
        </div>

        {reordering && canReorder && (
          <p className="hint reorder-hint">
            Drag a sticker where you want it, or select one and use the arrow keys. This is the order WhatsApp gets.
          </p>
        )}

        {journeyMode ? (
          <Suspense fallback={<div className="empty" role="status">Loading…</div>}>
            <JourneyScreen lib={lib} collections={collections} tab={journeyTab} onTab={setJourneyTab} />
          </Suspense>
        ) : folderMode ? (
          collections.length === 0 ? (
            <div className="empty">
              <StickerMark />
              <p className="empty-title">No collections yet</p>
              <p>{EMPTY_HINTS.collections}</p>
              <button type="button" className="button primary" onClick={() => setDialog('new-collection')}>
                New collection
              </button>
            </div>
          ) : shownCollections.length === 0 ? (
            <div className="empty">
              <p className="empty-title">Nothing matches “{query.trim()}”</p>
              <button type="button" className="button" onClick={() => setText('')}>
                Clear search
              </button>
            </div>
          ) : (
            <CollectionsOverview
              lib={lib}
              collections={shownCollections}
              covers={covers ?? new Map()}
              layout={layout}
              preview={preview}
              shuffle={shuffle}
              onOpen={(id) => show({ type: 'collection', id })}
            />
          )
        ) : (
          <>
            {stickers?.length === 0 && (
              <div className="empty">
                {query.trim() ? (
                  <>
                    <p className="empty-title">Nothing matches “{query.trim()}”</p>
                    <button type="button" className="button" onClick={() => setText('')}>
                      Clear search
                    </button>
                  </>
                ) : (
                  <>
                    <StickerMark />
                    <p className="empty-title">{total === 0 ? 'Start your collection' : 'Nothing here yet'}</p>
                    <p>{EMPTY_HINTS[view.type]}</p>
                    {(view.type === 'stickers' || view.type === 'gifs' || view.type === 'collection') && (
                      <button type="button" className="button primary" onClick={openAdd}>
                        {view.type === 'gifs' ? 'Add GIFs' : 'Add stickers'}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            <div
              className={['grid', layout === 'list' && 'list', densityClass(layout), reordering && canReorder && 'reordering'].filter(Boolean).join(' ')}
              ref={sorter.container}
              key={view.type === 'collection' ? view.id : view.type}
              role="group"
              aria-label="Stickers"
              onKeyDown={(event) => {
                // Arrow keys move between stickers. Reordering has its own use of them.
                const target = event.target as HTMLElement;
                if (reordering || !MOVES.includes(event.key) || !target.classList.contains('tile') || event.altKey || event.ctrlKey || event.metaKey) return;
                const tiles = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(':scope > .tile'));
                const boxes = tiles.map((tile) => tile.getBoundingClientRect());
                const rows = Math.max(1, Math.floor(window.innerHeight / Math.max(1, boxes[0]?.height ?? 100)) - 1);
                const to = nextTile(boxes, tiles.indexOf(target), event.key as Move, rows);
                if (to >= 0) {
                  event.preventDefault();
                  tiles[to].focus();
                  tiles[to].scrollIntoView({ block: 'nearest' });
                }
              }}
            >
              {shown.map((sticker, index) => (
                <Tile
                  key={sticker.id}
                  index={index}
                  lib={lib}
                  sticker={sticker}
                  layout={layout === 'list' ? 'list' : 'grid'}
                  live={gifLive === 'on'}
                  selecting={selected !== null}
                  selected={selected?.has(sticker.id) ?? false}
                  current={openId === sticker.id}
                  tabbable={(rover && shown.some((x) => x.id === rover) ? rover : shown[0]?.id) === sticker.id}
                  onFocused={() => setRover(sticker.id)}
                  onPress={() => press(sticker)}
                  onSend={() => void quickSend(sticker)}
                  onLongPress={() => void quickCopy(sticker)}
                  onNativeDrag={platform.startDrag ? () => void dragOut(sticker) : undefined}
                  onDragged={() => void lib.markUsed(sticker.id)}
                  sortable={
                    reordering && canReorder
                      ? {
                          register: sorter.register(sticker.id),
                          onPointerDown: sorter.start(sticker.id),
                          onKeyDown: sorter.key(sticker.id),
                          dragging: sorter.dragging === sticker.id,
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          </>
        )}
      </main>

      {hasStickers && !selected && !openId && !reordering && !folderMode && !journeyMode && (
        <button type="button" className="fab" aria-label="Add" onClick={openAdd}>
          <Icon name="plus" />
        </button>
      )}

      {openId && (
        <Inspector
          lib={lib}
          platform={platform}
          id={openId}
          collections={collections}
          onSend={(file, action) => void send(openId, file, action)}
          onDelete={() => void remove([openId])}
          onEdit={() => setEditId(openId)}
          onExport={() => setExportIds([openId])}
          onSent={() => {
            emitJourney({ type: 'shared', count: 1 });
            void lib.markUsed(openId);
          }}
          onDragged={() => void lib.markUsed(openId)}
          onClose={() => setOpenId(null)}
          notify={notify}
        />
      )}

      {(dialog === 'new-collection' || (dialog === 'rename-collection' && collection)) && (
        <Dialog
          title={dialog === 'new-collection' ? 'New collection' : 'Rename collection'}
          submitLabel={dialog === 'new-collection' ? 'Create' : 'Rename'}
          onClose={() => setDialog(null)}
          onSubmit={async (data) => {
            const name = String(data.get('name'));
            if (dialog === 'rename-collection') await lib.renameCollection(collection!.id, name);
            else show({ type: 'collection', id: (await lib.createCollection(name)).id });
          }}
        >
          <input
            className="field"
            name="name"
            aria-label="Collection name"
            placeholder="Collection name"
            defaultValue={dialog === 'rename-collection' ? collection?.name : ''}
            autoFocus
          />
        </Dialog>
      )}

      {dialog === 'merge' && collection && (
        <Dialog
          title={`Merge into “${collection.name}”`}
          submitLabel="Merge"
          onClose={() => setDialog(null)}
          onSubmit={async (data) => {
            const sources = data.getAll('source').map(String);
            if (!sources.length) throw new Error('Choose at least one collection');
            const undo = await lib.mergeCollections(collection.id, sources);
            notify(`Merged into “${collection.name}”.`, undo);
          }}
        >
          <p>The collections you pick move into this one and disappear from the list.</p>
          {collections
            .filter((c) => c.id !== collection.id)
            .map((c) => (
              <label key={c.id} className="check">
                <input type="checkbox" name="source" value={c.id} />
                {c.name} <span className="count">{c.count}</span>
              </label>
            ))}
        </Dialog>
      )}

      {dialog === 'share' && (
        <Dialog
          title="Share collections"
          submitLabel="Export ZIP"
          onClose={() => setDialog(null)}
          onSubmit={async (data) => {
            const picked = data.getAll('share').map(String);
            if (!picked.length) throw new Error('Choose at least one collection');
            await shareCollections(picked);
          }}
        >
          <p>Save a ZIP to import in another Sticker Kit, or send them straight to a device nearby.</p>
          {collections.map((c) => (
            <label key={c.id} className="check">
              <input type="checkbox" name="share" value={c.id} defaultChecked={collection?.id === c.id} />
              {c.name} <span className="count">{c.count}</span>
            </label>
          ))}
          <button
            type="button"
            className="button"
            onClick={(event) => {
              const picked = new FormData(event.currentTarget.form!).getAll('share').map(String);
              if (!picked.length) return;
              setSendIds(picked);
              setDialog('send');
            }}
          >
            Send directly…
          </button>
          <button
            type="button"
            className="button"
            onClick={(event) => {
              const picked = new FormData(event.currentTarget.form!).getAll('share').map(String);
              if (!picked.length) return;
              setDialog(null);
              void exportPackOf(picked);
            }}
          >
            Export for apps…
          </button>
        </Dialog>
      )}

      {dialog === 'send' && <SyncDialog lib={lib} platform={platform} mode={{ type: 'send', ids: sendIds }} onPreview={(ids) => void previewPack(ids)} onClose={() => setDialog(null)} />}
      {dialog === 'receive' && <SyncDialog lib={lib} platform={platform} mode={{ type: 'receive' }} onReceived={(ids, source, owned) => void receivePack(ids, source, owned)} onClose={() => setDialog(null)} />}

      {dialog === 'describe' && (
        <Dialog
          title={`Tags and details for ${chosen.length} ${chosen.length === 1 ? 'sticker' : 'stickers'}`}
          submitLabel="Apply"
          onClose={() => setDialog(null)}
          onSubmit={async (data) => {
            const text = (key: string) => String(data.get(key) ?? '').trim();
            const addTags = text('tags').split(',').map((t) => t.trim()).filter(Boolean);
            const changes: Parameters<Library['describeMany']>[1] = { ...(addTags.length && { addTags }) };
            if (text('emoji')) changes.emoji = parseEmoji(text('emoji'));
            if (text('alt')) changes.alt = text('alt');
            if (text('author')) changes.author = text('author');
            if (text('license')) changes.license = text('license');
            if (!Object.keys(changes).length) throw new Error('Fill in at least one thing to apply');
            const count = await lib.describeMany(chosen, changes);
            setSelected(null);
            notify(`Updated ${count} ${count === 1 ? 'sticker' : 'stickers'}.`);
          }}
        >
          <p className="hint">Only the boxes you fill in are changed. Tags are added to the ones a sticker already has. Nothing here is shared unless you export it or turn on writing tags into files.</p>
          <input className="field" name="tags" aria-label="Add tags" placeholder="Add tags, separated by commas" />
          <input className="field" name="emoji" aria-label="Emoji" placeholder="Emoji (up to 3)" />
          <input className="field" name="alt" aria-label="Description" placeholder="Description for screen readers" maxLength={500} />
          <input className="field" name="author" aria-label="Creator" placeholder="Creator name (optional)" maxLength={120} />
          <select className="field" name="license" aria-label="Licence" defaultValue="">
            <option value="">Licence: leave as is</option>
            {LICENSES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </Dialog>
      )}

      {dialog === 'add-to' && (
        <Dialog
          title="Add to collection"
          submitLabel="Add"
          onClose={() => setDialog(null)}
          onSubmit={async (data) => {
            const name = String(data.get('name') ?? '').trim();
            const id = name ? (await lib.createCollection(name)).id : String(data.get('collection') ?? '');
            if (!id) throw new Error('Choose a collection or name a new one');
            await lib.addToCollection(id, chosen);
            setSelected(null);
            notify('Added to the collection.');
          }}
        >
          {collections.map((c) => (
            <label key={c.id} className="check">
              <input type="radio" name="collection" value={c.id} />
              {c.name}
            </label>
          ))}
          <input className="field" name="name" aria-label="New collection name" placeholder="Or name a new collection" />
        </Dialog>
      )}

      {(dialog === 'shrink' || dialog === 'convert') && (
        <ShrinkSheet
          lib={lib}
          ids={dialog === 'convert' ? movingChosen : chosen}
          convert={dialog === 'convert'}
          onClose={() => setDialog(null)}
          onDone={(message, undo) => {
            setSelected(null);
            notify(message, undo);
          }}
        />
      )}

      {exportIds && (
        <ExportSheet
          lib={lib}
          ids={exportIds}
          device={platform}
          packName={exportPack}
          onClose={() => {
            setExportIds(null);
            setExportPack(undefined);
          }}
          onDone={(message) => {
            setSelected(null);
            notify(message);
          }}
        />
      )}

      {dialog === 'sync' && <SyncDialog lib={lib} platform={platform} onReceived={(ids, source, owned) => void receivePack(ids, source, owned)} onClose={() => setDialog(null)} />}

      {opening && (
        <Suspense fallback={null}>
          <PackOpening
            lib={lib}
            pack={opening.pack}
            preview={opening.preview}
            onOpened={emitPackOpened}
            onAddToCollection={(ids) => {
              setSelected(new Set(ids));
              setOpening(null);
              setDialog('add-to');
            }}
            onClose={() => setOpening(null)}
          />
        </Suspense>
      )}

      {dialog === 'appearance' && <AppearanceSheet choice={themeChoice} onChange={changeTheme} onClose={() => setDialog(null)} />}
      {dialog === 'about' && <AboutDialog updates={updates} onClose={() => setDialog(null)} />}

      <nav className="tabbar" aria-label="Library">
        {TABS.map(({ screen, label, icon }) => (
          <button key={screen.type} type="button" aria-current={activeTab === screen.type || undefined} onClick={() => show(screen)}>
            <span className="tab-icon">
              <Icon name={icon} />
            </span>
            <span className="tab-label">{label}</span>
          </button>
        ))}
        <button type="button" aria-expanded={menu} aria-label={pending ? 'More, update available' : 'More'} onClick={() => setMenu(true)}>
          <span className="tab-icon">
            <Icon name="more" />
            {pending && <span className="dot" />}
          </span>
          <span className="tab-label">More</span>
        </button>
      </nav>

      {editId && editingVideo && (
        <VideoEditor
          lib={lib}
          id={editId}
          backRef={editorBack}
          onSaved={(message, undo) => {
            setOpenId(null);
            notify(message, undo);
            emitJourney({ type: 'made', count: 1 });
          }}
          onClose={() => setEditId(null)}
        />
      )}
      {editId && !editingVideo && editingGif === true && (
        <GifEditor
          lib={lib}
          id={editId}
          backRef={editorBack}
          onSaved={(message, undo) => {
            setOpenId(null);
            notify(message, undo);
            emitJourney({ type: 'made', count: 1 });
          }}
          onClose={() => setEditId(null)}
        />
      )}
      {editId && !editingVideo && editingGif === false && (
        <Editor
          lib={lib}
          id={editId}
          backRef={editorBack}
          startTool={fromAdd ? 'reshape' : undefined}
          onSaved={(message, undo) => {
            setOpenId(null);
            notify(message, undo);
            emitJourney({ type: 'made', count: 1 });
          }}
          onClose={() => {
            setEditId(null);
            setFromAdd(false);
          }}
        />
      )}

      {dropping && <div className="drop-overlay">Drop to add</div>}

      <div className="toasts" role="status">
        {progress && <div className="toast">{progress}…</div>}
        {toast && !progress && (
          <div className="toast" key={toast.key}>
            <span>{toast.message}</span>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  toast.action!.run();
                  setToast(null);
                }}
              >
                {toast.action.label}
              </button>
            )}
            {toast.undo && (
              <button type="button" onClick={() => {
                void toast.undo!();
                setToast(null);
              }}>
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
