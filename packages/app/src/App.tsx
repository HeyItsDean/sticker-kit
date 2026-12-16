import { lazy, Suspense, type CSSProperties, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CATEGORIES, CATEGORY_LABEL, countLabel, exportBackup, HOME_NAME, LICENSES, parseEmoji, type Category, type CollectionSummary, type Library, type Sticker, type Undo, type View } from '@stickerkit/core';
import { EMOTICON_IDEAS, EMOTICON_STYLE, renderEmoticon } from './emoticon';
import { AboutDialog } from './components/AboutDialog';
import { InstallDialog } from './components/InstallDialog';
import { InstallBanner } from './components/InstallBanner';
import { isInstalled, requestPersistence } from './install';
import { SyncDialog } from './components/SyncDialog';
import { CollectionStyleSheet } from './components/CollectionStyleSheet';
import { AddTargetSheet } from './components/AddTargetSheet';
import { CollectionsOverview } from './components/CollectionsOverview';
import { Dialog } from './components/Dialog';
import { WhatsAppNotice, WhatsAppSheet, WhatsAppWebSheet, describeHere, whatsAppLabel } from './components/WhatsAppSheet';
import { Editor } from './components/Editor';
import { GifEditor } from './components/GifEditor';
import { VideoEditor } from './components/VideoEditor';
import { SoundEditor } from './components/SoundEditor';
import { SoundAddSheet } from './components/SoundAddSheet';
import { importSound, isSoundFile, type SoundSource } from './sound/add';
import { playSound } from './sound/player';
import { Icon, StickerMark, type IconName } from './components/Icon';
import { Inspector } from './components/Inspector';
import { ExportSheet } from './components/ExportSheet';
import { ShrinkSheet } from './components/ShrinkSheet';
import { Sheet } from './components/Sheet';
import { ContextMenu, type MenuItem } from './components/ContextMenu';
import { HoldButton } from './components/HoldButton';
import type { Point } from './components/useHold';
import { DRAG_TYPE, Tile } from './components/Tile';
import { VIEW_MODES, VIEW_MODE_INFO, densityClass, type ViewMode } from './viewMode';
import { MOVES, nextTile, type Move } from './gridKeys';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useReorder } from './components/useReorder';
import { usePersistent } from './hooks';
import { buildPack, emitPackOpened, packOpenedDetail, type Pack, type PackSource } from './packs/opening';
import { getPackOpening, useAutoTagOffer, outgoing, useMotionSetting, usePreviewSetting, useShareSetting, useShuffle } from './settings';
import { buttonLabel, shownPlatforms } from './shareTargets';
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
import { checkBadges, useBadgeWatcher } from './journey/watch';
import { getJourney, useJourney } from './journey/store';
import { deliverStarter } from './starter/deliver';
import { SmartTagsOffer, SmartTagsSheet } from './components/SmartTagsSheet';
import { useAutoTagging } from './autotag/useAutoTag';
import { getJobs, tag as tagStickers } from './autotag/jobs';
import { isInstalled as isModelInstalled } from './autotag/store';
import { resetStarter } from './starter/state';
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

type OpenDialog = 'whatsapp' | 'whatsapp-web' | 'pack-to' | 'new-collection' | 'rename-collection' | 'merge' | 'add-to' | 'about' | 'sync' | 'share' | 'send' | 'receive' | 'appearance' | 'shrink' | 'convert' | 'describe' | 'emoticon' | 'install' | 'smart-tags' | 'smart-tags-offer' | 'sound-add' | null;

/** Everything the app can show: a list of stickers, or the folders that hold them. */
type Screen = View | { type: 'collections'; kind: Category } | { type: 'journey' };

/** What each category is called, its icon and what it holds, for the switcher and the menus. */
const CATEGORY_INFO: Record<Category, { icon: IconName; hint: string; add: string }> = {
  stickers: { icon: 'stickers', hint: 'Pictures and cut-outs', add: 'Add stickers' },
  gifs: { icon: 'gif', hint: 'GIFs and moving pictures', add: 'Add animations' },
  emoticons: { icon: 'emoticon', hint: 'Text faces like :-)', add: 'New emoticon' },
  soundbites: { icon: 'soundbite', hint: 'Short sounds to play and share', add: 'Add soundbites' },
};

/** The kind a collection is; ones from before kinds existed count as stickers until the library sorts them. */
const kindOf = (c: { kind?: Category }): Category => c.kind ?? 'stickers';

/** The category a screen is about, when it is about one. */
function categoryOfScreen(screen: Screen, collections: { id: string; kind?: Category }[]): Category | null {
  if (screen.type === 'collections') return screen.kind;
  if (screen.type === 'collection') {
    const found = collections.find((c) => c.id === screen.id);
    return found ? kindOf(found) : null;
  }
  return screen.type === 'stickers' || screen.type === 'gifs' || screen.type === 'emoticons' || screen.type === 'soundbites' ? screen.type : null;
}

const ACCEPT = 'audio/*,.mp3,.m4a,.wav,.ogg,.oga,.opus,.aac,.flac,.weba,image/png,image/apng,image/jpeg,image/gif,image/webp,.zip,application/zip,video/webm,.webm,video/mp4,.mp4,.m4v,image/svg+xml,.svg,.tgs,.lottie,.json,application/json';
/** The places that are not a category: what was used lately, what is loved, and the globe. */
const NAV: { screen: Screen; label: string; icon: IconName }[] = [
  { screen: { type: 'recent' }, label: 'Recent', icon: 'clock' },
  { screen: { type: 'favorites' }, label: 'Favourites', icon: 'heart' },
  { screen: { type: 'journey' }, label: 'Globe', icon: 'globe' },
];

const SCREEN_TITLES: Record<string, string> = { recent: 'Recent', favorites: 'Favourites', journey: 'Globe', all: 'Everything', stickers: 'Stickers', gifs: 'Animations', emoticons: 'Emoticons', soundbites: 'Soundbites' };

const EMPTY_HINTS: Record<Screen['type'], string> = {
  all: 'Add files, folders or a ZIP. You can also paste, or drop them anywhere here.',
  stickers: 'Add pictures, files, folders or a ZIP. You can also paste, or drop them anywhere here.',
  gifs: 'Add GIFs, videos or other moving pictures. You can also share one to Sticker Kit from another app.',
  emoticons: 'Add text faces like :-) and keep them here, ready to paste.',
  soundbites: 'Record a sound, add a sound file, or take the sound from a video. Tap a pad to play it.',
  recent: 'What you send, copy or drag out shows up here, newest first.',
  favorites: 'Open a sticker or animation and press the heart to keep it here.',
  collection: 'Add files while this collection is open, or pick stickers with Select and add them here.',
  collections: 'Everything lives in a collection, like a folder. Make one to start.',
  journey: '',
};

/** The tab a screen belongs to. A collection is inside the Collections tab. */
const tabOf = (screen: Screen): Screen['type'] => (screen.type === 'collection' || screen.type === 'stickers' || screen.type === 'gifs' || screen.type === 'emoticons' || screen.type === 'soundbites' ? 'collections' : screen.type);

export function App({ lib, platform }: { lib: Library; platform: Platform }) {
  const [view, setView] = useState<Screen>({ type: 'collections', kind: 'stickers' });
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
  const [shareChoice] = useShareSetting();
  // Only platforms that have packs and that the person turned on in Share settings.
  const packPlatforms = shownPlatforms(shareChoice).filter((p) => p.pack);
  const [styling, setStyling] = useState(false);
  /** The quick action menu, opened by holding down or right-clicking a sticker or a collection. */
  const [quick, setQuick] = useState<{ at: Point; sticker?: Sticker; collection?: CollectionSummary } | null>(null);
  /** Stickers the quick menu is acting on when it opens Add to collection. */
  const [quickIds, setQuickIds] = useState<string[] | null>(null);
  const [reordering, setReordering] = useState(false);
  // The one sticker the Tab key stops at; the arrow keys go from there.
  const [rover, setRover] = useState<string | null>(null);
  const [layout, setLayout] = usePersistent<ViewMode>('sticker-kit.layout', 'grid', VIEW_MODES);
  const [themeChoice, changeTheme] = useTheme();
  // The "reduce motion" choice is read by the stylesheet from the page itself.
  const [motionSetting] = useMotionSetting();
  // Ask for kept storage every launch: installed copies are usually granted it, and a browser that said no asks again later.
  useEffect(() => void requestPersistence(), []);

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
  // The category switcher that opens from the middle button of the tab bar.
  const [switching, setSwitching] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** Closes the category switcher with a short exit, so it folds away instead of vanishing. */
  const closeSwitcher = useCallback(() => {
    setLeaving(true);
    window.setTimeout(() => {
      setSwitching(false);
      setLeaving(false);
    }, 150);
  }, []);
  // Set while the app is asking which collection something goes into. `kind` narrows the list; null shows every kind.
  const [choosing, setChoosing] = useState<{ kind: Category | null; resolve: (choice: { id: string; kind: Category } | null) => void } | null>(null);
  // The collection picked for the files about to be chosen; used once by the next add.
  const addTarget = useRef<string | null>(null);
  // Set when the Add sheet made a choice, so closing it afterwards does not read as backing out.
  const choiceMade = useRef(false);
  const emoticonTarget = useRef<string | null>(null);
  const soundTarget = useRef<string | null>(null);
  const [viewing, setViewing] = useState(false);
  // On a phone or tablet, Add asks where the picture comes from (camera, photos or files). With a mouse it opens the file picker.
  const openPicker = () => {
    if (matchMedia('(pointer: coarse)').matches) setAdding(true);
    else filesRef.current?.click();
  };

  // Nothing lives outside a collection. Older libraries and things that arrived by sync get sorted on the way in.
  useEffect(() => {
    void lib.ensureHomes().catch(() => undefined);
    // Grid pictures of turned phone photos were squashed once; draw them again, once.
    if (localStorage.getItem('sticker-kit.photo-thumbs') !== '2')
      void lib
        .redrawPhotoThumbnails()
        .then(() => localStorage.setItem('sticker-kit.photo-thumbs', '2'))
        .catch(() => undefined);
    // Emoticons drawn by an older look are redrawn from their text, once.
    const key = 'sticker-kit.emoticon-style';
    if (localStorage.getItem(key) !== String(EMOTICON_STYLE)) {
      void lib
        .redrawEmoticons((text) => renderEmoticon(text))
        .then(() => localStorage.setItem(key, String(EMOTICON_STYLE)))
        .catch(() => undefined);
    }
  }, [lib]);
  const collections = useLiveQuery(() => lib.collections(), [lib]) ?? [];
  // A moving picture opens in the GIF editor; stills (and GIFs already made still) open in the sticker editor.
  // Decided once, when the editor opens, so saving a GIF as a still does not swap the screen under the person.
  const [editorKind, setEditorKind] = useState<{ id: string; gif: boolean; video: boolean; sound: boolean }>();
  useEffect(() => {
    if (!editId) return;
    let live = true;
    void lib.db.stickers.get(editId).then((record) => live && setEditorKind({ id: editId, gif: !!record?.animated, video: !!record?.mime.startsWith('video/'), sound: !!record?.mime.startsWith('audio/') }));
    return () => {
      live = false;
    };
  }, [lib, editId]);
  const editingGif = editId && editorKind?.id === editId ? editorKind.gif && !editorKind.video && !editorKind.sound : undefined;
  const editingVideo = !!editId && editorKind?.id === editId && editorKind.video;
  const editingSound = !!editId && editorKind?.id === editId && editorKind.sound;
  const stickers = useLiveQuery(
    () =>
      view.type === 'journey' || (view.type === 'collections' && !query.trim())
        ? Promise.resolve([] as Sticker[])
        : // Typing in a category looks through everything of that kind, not only the collection names.
          lib.list({ view: view.type === 'collections' ? { type: view.kind } : view, text: query }),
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

  // The starter pack from Sticker Kit: the welcome pack the first time (or after an update), then whatever badges unlock.
  const [journeyState] = useJourney();
  const unlockedKey = Object.keys(journeyState.unlocked).sort().join(',');
  const [starterTick, setStarterTick] = useState(0);
  useEffect(() => {
    if (total === undefined || opening) return;
    void (async () => {
      await checkBadges(lib).catch(() => []);
      const pack = await deliverStarter(lib, Object.keys(getJourney().unlocked)).catch(() => null);
      if (!pack) return;
      if (getPackOpening() === 'off') notify(`${pack.stickers.length} new from the Sticker Kit starter pack.`);
      else setOpening({ pack, preview: false });
    })();
  }, [lib, total === undefined, unlockedKey, starterTick, opening === null]);

  // Smart tags: tag new stickers as they come, and offer the download once, after the welcome pack is out of the way.
  useAutoTagging(lib);
  const [autoOffer] = useAutoTagOffer();
  useEffect(() => {
    if (autoOffer !== 'new' || !total || opening || dialog) return;
    const timer = setTimeout(() => setDialog((d) => d ?? 'smart-tags-offer'), 4000);
    return () => clearTimeout(timer);
  }, [autoOffer, total, opening, dialog]);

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
      const sounds = records.filter((s) => s.mime.startsWith('audio/')).length;
      const first = records[0];
      notify(
        summarize(report, moving, sounds),
        undefined,
        first && first.mime.startsWith('audio/')
          ? { label: 'Edit', run: () => setEditId(first.id) }
          : first && !first.animated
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
      // Ask the browser not to clear the library when the disk runs low.
      if (report.added.length) void requestPersistence();
    },
    [lib, notify, warnAboutFlashing],
  );

  /** Asks what and where: with no kind it asks the kind first, then which collection. Resolves to the choice, or null when the person backs out. */
  const askCollection = useCallback(
    (kind: Category | null) => new Promise<{ id: string; kind: Category } | null>((resolve) => setChoosing({ kind, resolve })),
    [],
  );

  // Everything lives in a collection. Inside one, that collection is the default. A picked target (from the Add button)
  // is used once; anything else (a drop, a paste, a file from another app) asks first.
  const add = useCallback(
    async (picked: Picked[], unreadable: IncomingProblem[] = []) => {
      let target = addTarget.current ?? (view.type === 'collection' ? view.id : null);
      addTarget.current = null;
      // A ZIP (a backup, a shared pack) says where its own things go; the library files the rest.
      const onlyZips = picked.length > 0 && picked.every(({ file }) => /\.zip$/i.test(file.name) || file.type === 'application/zip');
      if (!target && onlyZips) return addPicked(picked, undefined, unreadable);
      if (!target) {
        const moving = picked.some(({ file }) => !isSoundFile(file) && (/\.(gif|webm|mp4|m4v|apng)$/i.test(file.name) || /gif|video/.test(file.type)));
        const sounds = picked.length > 0 && picked.every(({ file }) => isSoundFile(file));
        const chosen = await askCollection(categoryOfScreen(view, collections) ?? (sounds ? 'soundbites' : moving ? 'gifs' : 'stickers'));
        if (!chosen) return;
        target = chosen.id;
      }
      await addPicked(picked, target, unreadable);
    },
    [addPicked, askCollection, collections, view],
  );

  /** The Add button: inside a collection that one is the default. Anywhere else, ask what to add, then which collection. */
  const startAdd = useCallback(async () => {
    let target: string;
    let kindOfTarget: Category;
    if (view.type === 'collection') {
      target = view.id;
      kindOfTarget = kindOf(collections.find((c) => c.id === view.id) ?? {});
    } else {
      const chosen = await askCollection(null);
      if (!chosen) return;
      target = chosen.id;
      kindOfTarget = chosen.kind;
    }
    if (kindOfTarget === 'emoticons') {
      emoticonTarget.current = target;
      setDialog('emoticon');
      return;
    }
    if (kindOfTarget === 'soundbites') {
      soundTarget.current = target;
      setDialog('sound-add');
      return;
    }
    addTarget.current = target;
    openPicker();
  }, [askCollection, collections, view]);

  // Files other apps send in. They always land in the library itself, and the grid shows them.
  const addRef = useRef(add);
  useEffect(() => {
    addRef.current = add;
  }, [add]);
  useEffect(
    () =>
      platform.onIncoming?.((files, skipped) => {
        setText('');
        setOpenId(null);
        setSelected(null);
        setReordering(false);
        void addRef.current(fromFiles(files), skipped);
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
    else if (switching) closeSwitcher();
    else if (view.type === 'collection') setView({ type: 'collections', kind: categoryOfScreen(view, collections) ?? 'stickers' });
    else return false;
    return true;
  }, [collections, dialog, editId, menu, openId, options, reordering, selected, styling, switching, view]);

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

  /** An emoticon is pasted as text, so sending one copies the text itself. */
  const copyText = async (sticker: Sticker) => {
    try {
      await navigator.clipboard.writeText(sticker.text ?? sticker.name);
      notify(`Copied ${sticker.text}`);
      emitJourney({ type: 'shared', count: 1 });
      await lib.markUsed(sticker.id);
    } catch {
      notify('Couldn’t copy. Open it and select the text instead.');
    }
  };

  /** Keeps a sticker that looks like the emoticon's chip, in the sticker collection of the person's choice (the default one). */
  const makeSticker = async (sticker: Sticker) => {
    try {
      const bytes = await renderEmoticon(sticker.text!, { sticker: true });
      const report = await lib.add([{ name: sticker.text!, bytes }], {});
      notify(report.added.length ? 'Made a sticker from it. Find it in Stickers.' : 'You already have that sticker.');
    } catch {
      notify('Couldn’t make a sticker from that.');
    }
  };

  const quickSend = async (sticker: Sticker) => {
    if (sticker.text) return copyText(sticker);
    const file = await stickerFile(sticker);
    if (file) await send(sticker.id, file, platform.actions(sticker)[0]);
  };

  // Holding a sticker copies it, so it can be pasted straight into a chat.
  const quickCopy = async (sticker: Sticker) => {
    if (sticker.text) return copyText(sticker);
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
    if (view.type === 'journey') return;
    const [first] = await lib.list({ view: view.type === 'collections' ? { type: view.kind } : view, text: typed });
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

  /** Nothing is deleted without asking first: this names what will go and how many. */
  const [confirming, setConfirming] = useState<{ title: string; body: string; label: string; run(): Promise<void> } | null>(null);

  const askRemove = (ids: string[]) => {
    const one = ids.length === 1 ? (stickers?.find((s) => s.id === ids[0])?.name ?? 'this sticker') : '';
    setConfirming({
      title: ids.length === 1 ? 'Delete this sticker?' : `Delete ${ids.length} stickers?`,
      body: ids.length === 1 ? `“${one}” will be deleted from everywhere it is kept. You can undo it for a few seconds afterwards.` : `${ids.length} stickers will be deleted from everywhere they are kept. You can undo it for a few seconds afterwards.`,
      label: 'Delete',
      run: () => remove(ids),
    });
  };

  const askDeleteCollection = (target: CollectionSummary) =>
    setConfirming({
      title: `Delete “${target.name}”?`,
      body: `The collection and its ${countLabel(target.count, target.kind)} will go. Anything that is only in it moves to “${HOME_NAME[kindOf(target)]}”. You can undo it for a few seconds afterwards.`,
      label: 'Delete collection',
      run: () => deleteCollection(target),
    });

  const remove = async (ids: string[]) => {
    const undo = await lib.remove(ids);
    setOpenId(null);
    setSelected(null);
    notify(ids.length === 1 ? 'Deleted 1 sticker.' : `Deleted ${ids.length} stickers.`, undo);
  };

  const deleteCollection = async (target: CollectionSummary) => {
    const undo = await lib.removeCollection(target.id);
    if (view.type === 'collection' && view.id === target.id) show({ type: 'collections', kind: kindOf(target) });
    notify(`Deleted the collection “${target.name}”. Anything only in it moved to “${HOME_NAME[kindOf(target)]}”.`, undo);
  };

  /** Opens a collection, then the sheet that works on the collection being shown. */
  const openThen = (target: CollectionSummary, then: () => void) => {
    show({ type: 'collection', id: target.id });
    then();
  };

  const stickerMenu = (sticker: Sticker): MenuItem[] => {
    const items: MenuItem[] = [
      { label: 'Open', icon: 'eye', onSelect: () => setOpenId(sticker.id) },
      ...(sticker.mime.startsWith('audio/') ? [{ label: 'Play', icon: 'play' as IconName, onSelect: () => void playPad(sticker) }] : []),
      sticker.mime.startsWith('audio/')
        ? { label: 'Share', icon: 'share' as IconName, onSelect: () => void quickSend(sticker) }
        : { label: sticker.text ? 'Copy text' : 'Copy', icon: 'copy' as IconName, onSelect: () => void quickCopy(sticker) },
      { label: sticker.favorite ? 'Remove from favourites' : 'Favourite', icon: 'heart', onSelect: () => void lib.setFavorite([sticker.id], !sticker.favorite).then(() => notify(sticker.favorite ? 'Removed from favourites.' : 'Added to favourites.')) },
    ];
    if (sticker.text) items.push({ label: 'Make a sticker', icon: 'stickers', onSelect: () => void makeSticker(sticker) });
    else items.push({ label: 'Edit', icon: 'edit', onSelect: () => { setOpenId(null); setEditId(sticker.id); } });
    items.push({ label: 'Add to collection', icon: 'folderPlus', onSelect: () => { setQuickIds([sticker.id]); setDialog('add-to'); } });
    if (view.type === 'collection' && collection) {
      items.push({
        label: 'Remove from collection',
        icon: 'folderMinus',
        onSelect: () => void lib.removeFromCollection(collection.id, [sticker.id]).then((undo) => notify(`Removed from “${collection.name}”.`, undo)),
      });
    }
    if (!sticker.text && !sticker.mime.startsWith('audio/')) items.push({ label: 'Export for apps…', icon: 'share', onSelect: () => setExportIds([sticker.id]) });
    items.push({ label: 'Select', icon: 'check', onSelect: () => setSelected(new Set([sticker.id])), divider: true });
    items.push({ label: 'Delete', icon: 'trash', danger: true, onSelect: () => askRemove([sticker.id]) });
    return items;
  };

  /** Smart tags for everything in a collection. Offers the download first if it is not on the device. */
  const tagCollection = async (collectionId: string) => {
    if (!isModelInstalled('vision')) return setDialog('smart-tags');
    const list = await lib.list({ view: { type: 'collection', id: collectionId } });
    notify(`Tagging ${list.length} ${list.length === 1 ? 'sticker' : 'stickers'}. Progress is in More, Smart tags.`);
    await tagStickers(lib, list);
    notify(getJobs().taggingResult ?? 'Tagging finished.');
  };

  const collectionMenu = (target: CollectionSummary): MenuItem[] => [
    { label: 'Open', icon: 'folder', onSelect: () => show({ type: 'collection', id: target.id }) },
    { label: 'Rename', icon: 'edit', onSelect: () => openThen(target, () => setDialog('rename-collection')) },
    { label: 'Share as a ZIP', icon: 'download', onSelect: () => void shareCollections([target.id]) },
    ...(kindOf(target) === 'soundbites'
      ? []
      : [
          { label: whatsAppLabel(target.id), icon: 'share' as IconName, onSelect: () => openThen(target, () => setDialog(platform.whatsapp ? 'whatsapp' : 'whatsapp-web')) },
          ...(packPlatforms.length > 0 ? [{ label: 'Add pack to…', icon: 'folderPlus' as IconName, onSelect: () => openThen(target, () => setDialog('pack-to')) }] : []),
          { label: 'Export for apps…', icon: 'share' as IconName, onSelect: () => void exportPackOf([target.id]) },
          { label: 'Smart tags for this collection', icon: 'tag' as IconName, onSelect: () => void tagCollection(target.id) },
          { label: 'Outline for all stickers', icon: 'outline' as IconName, onSelect: () => openThen(target, () => setStyling(true)) },
        ]),
    { label: 'Delete collection', icon: 'trash', danger: true, divider: true, onSelect: () => askDeleteCollection(target) },
  ];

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
      if (message) {
        notify(message);
        emitJourney({ type: 'pack-shared', count: 1 });
      }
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

  /** Plays a soundbite, or stops it if it is the one playing. */
  const playPad = async (sticker: Sticker) => {
    try {
      const stored = await lib.file(sticker.id);
      if (!stored) return notify('That soundbite is not in your library any more.');
      await playSound(sticker.id, stored.bytes, sticker.mime);
      void lib.markUsed(sticker.id);
    } catch (error) {
      notify((error as Error).message);
    }
  };

  /** Brings a sound (or a video's sound, or a recording) in as a soundbite. Opens it in the editor when asked. */
  const takeSound = async (source: SoundSource, collectionId: string | undefined, edit: boolean) => {
    setProgress('Reading the sound');
    try {
      const report = await importSound(lib, source, collectionId ? { collectionId } : {});
      const id = report.added[0] ?? report.existing[0];
      if (!id) return notify(`Couldn’t add that sound: ${report.skipped[0]?.reason ?? 'it could not be read'}.`);
      emitJourney({ type: 'added', count: report.added.length });
      void requestPersistence();
      setProgress('');
      if (edit) setEditId(id);
      else notify('Added 1 soundbite.', undefined, { label: 'Edit', run: () => setEditId(id) });
    } finally {
      setProgress('');
    }
  };

  const press = (sticker: Sticker) => {
    if (!selected) {
      if (sticker.mime.startsWith('audio/')) void playPad(sticker);
      else setOpenId(sticker.id);
      return;
    }
    const next = new Set(selected);
    if (!next.delete(sticker.id)) next.add(sticker.id);
    setSelected(next);
  };

  const screenKind = categoryOfScreen(view, collections);
  const title =
    view.type === 'collection'
      ? (collection?.name ?? 'Collection')
      : view.type === 'collections'
        ? CATEGORY_LABEL[view.kind]
        : (SCREEN_TITLES[view.type] ?? 'Stickers');
  // The folders of a category. Typing in the search box swaps them for the matching items.
  const folderMode = view.type === 'collections' && !query.trim();
  const journeyMode = view.type === 'journey';
  const kindCollections = useMemo(
    () => (view.type === 'collections' ? collections.filter((c) => kindOf(c) === view.kind) : collections),
    [collections, view],
  );
  const shownCollections = kindCollections;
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
  const openAdd = () => void startAdd();

  return (
    <div className={[openId && 'inspecting', (menu || options || styling) && 'sheeting', 'app'].filter(Boolean).join(' ')}>
      <nav className="sidebar" aria-label="Library">
        <h1 className="wordmark">Sticker Kit</h1>
        <ul>
          {NAV.map(({ screen, label, icon }) => (
            <li key={screen.type}>
              <button type="button" aria-current={view.type === screen.type || undefined} onClick={() => show(screen)}>
                <Icon name={icon} />
                <span className="label">{label}</span>
              </button>
            </li>
          ))}
        </ul>
        {CATEGORIES.map((kind) => (
          <section key={kind} aria-label={CATEGORY_LABEL[kind]}>
            <div className="sidebar-heading">
              <h2>
                <button type="button" aria-current={(view.type === 'collections' && view.kind === kind) || undefined} onClick={() => show({ type: 'collections', kind })}>
                  {CATEGORY_LABEL[kind]}
                </button>
              </h2>
              <button
                type="button"
                className="icon-button"
                aria-label={`New ${CATEGORY_LABEL[kind].toLowerCase()} collection`}
                onClick={() => {
                  setView({ type: 'collections', kind });
                  setDialog('new-collection');
                }}
              >
                <Icon name="plus" />
              </button>
            </div>
            <ul>
              {collections
                .filter((item) => kindOf(item) === kind)
                .map((item) => (
                  <li key={item.id}>
                    <HoldButton
                      aria-current={collection?.id === item.id || undefined}
                      onClick={() => show({ type: 'collection', id: item.id })}
                      onHold={(at) => setQuick({ at, collection: item })}
                    >
                      <Icon name="folder" />
                      <span className="label">{item.name}</span>
                      <span className="count">{item.count}</span>
                    </HoldButton>
                  </li>
                ))}
            </ul>
          </section>
        ))}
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
              onClick={() => askRemove(chosen)}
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
              placeholder={screenKind ? `Search ${CATEGORY_LABEL[screenKind].toLowerCase()}` : 'Search'}
              aria-label={screenKind ? `Search ${CATEGORY_LABEL[screenKind].toLowerCase()}` : 'Search'}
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
          <button type="button" onClick={() => setDialog('smart-tags')}>
            <Icon name="tag" />
            Smart tags
          </button>
          <button
            type="button"
            onClick={() => {
              resetStarter();
              setStarterTick((n) => n + 1);
            }}
          >
            <Icon name="stickers" />
            Reopen the starter pack
          </button>
          {platform.id === 'web' && !isInstalled() && (
            <button type="button" onClick={() => setDialog('install')}>
              <Icon name="download" />
              Install the app
            </button>
          )}
          <button type="button" onClick={() => setDialog('about')}>
            <Icon name="info" />
            About and updates
            {pending && <span className="dot inline" />}
          </button>
        </Sheet>
      )}

      {confirming && (
        <Dialog
          title={confirming.title}
          submitLabel={confirming.label}
          danger
          onClose={() => setConfirming(null)}
          onSubmit={confirming.run}
        >
          <p>{confirming.body}</p>
        </Dialog>
      )}

      {quick && (
        <ContextMenu
          title={quick.sticker?.name ?? quick.collection?.name ?? ''}
          at={quick.at}
          items={quick.sticker ? stickerMenu(quick.sticker) : quick.collection ? collectionMenu(quick.collection) : []}
          onClose={() => setQuick(null)}
        />
      )}

      {dialog === 'pack-to' && collection && (
        <Sheet label="Add pack to" kind="menu" closeOnPress onClose={() => setDialog(null)}>
          {packPlatforms.map((p) => (
            <button key={p.id} type="button" onClick={() => (p.id === 'whatsapp' ? setDialog(platform.whatsapp ? 'whatsapp' : 'whatsapp-web') : void exportPackOf([collection.id]))}>
              <Icon name="folderPlus" />
              {buttonLabel(p)}
            </button>
          ))}
        </Sheet>
      )}

      {dialog === 'whatsapp' && collection && platform.whatsapp && (
        <WhatsAppSheet lib={lib} wa={platform.whatsapp} collection={collection} notify={notify} onClose={() => setDialog(null)} />
      )}

      {dialog === 'whatsapp-web' && collection && (
        <WhatsAppWebSheet
          here={describeHere(platform.id)}
          collectionName={collection.name}
          onExport={() => void exportPackOf([collection.id])}
          onShareZip={() => void shareCollections([collection.id])}
          onClose={() => setDialog(null)}
        />
      )}

      {options && collection && (
        <Sheet label="Collection options" kind="menu" closeOnPress onClose={() => setOptions(false)}>
          {kindOf(collection) !== 'soundbites' && (
            <button type="button" onClick={() => setStyling(true)}>
              <Icon name="edit" />
              Outline for all stickers
            </button>
          )}
          <button type="button" onClick={() => setDialog('rename-collection')}>
            <Icon name="edit" />
            Rename
          </button>
          {kindOf(collection) !== 'soundbites' && (
            <button type="button" onClick={() => void tagCollection(collection.id)}>
              <Icon name="tag" />
              Smart tags for this collection
            </button>
          )}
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
          {kindOf(collection) !== 'soundbites' && (
            <>
              <button type="button" onClick={() => setDialog(platform.whatsapp ? 'whatsapp' : 'whatsapp-web')}>
                <Icon name="share" />
                {whatsAppLabel(collection.id)}
              </button>
              {packPlatforms.length > 0 && (
                <button type="button" onClick={() => setDialog('pack-to')}>
                  <Icon name="folderPlus" />
                  Add pack to…
                </button>
              )}
              <button type="button" onClick={() => void exportPackOf([collection.id])}>
                <Icon name="share" />
                Export for apps…
              </button>
            </>
          )}
          {collections.filter((c) => kindOf(c) === kindOf(collection)).length > 1 && (
            <button type="button" onClick={() => setDialog('merge')}>
              <Icon name="folderPlus" />
              Merge other collections in
            </button>
          )}
          <hr />
          <button
            type="button"
            onClick={() => askDeleteCollection(collection)}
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

      <main className={journeyMode && journeyTab === 'globe' ? 'main main-fixed' : 'main'}>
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

        {collection && kindOf(collection) !== 'soundbites' && platform.whatsapp && <WhatsAppNotice lib={lib} wa={platform.whatsapp} collection={collection} notify={notify} />}

        <div className="view-header">
          <h2>{title}</h2>
          <div className="row">
            {screenKind === 'gifs' && !folderMode && hasStickers && (
              <button
                type="button"
                className="button quiet live-toggle"
                aria-pressed={gifLive === 'on'}
                title="Play every animation in the list"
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
            {(folderMode ? kindCollections.length > 0 : hasStickers) && (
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
            {collection && kindOf(collection) !== 'soundbites' && (
              <button type="button" className="button" title="Send this collection to WhatsApp as a sticker pack" onClick={() => setDialog(platform.whatsapp ? 'whatsapp' : 'whatsapp-web')}>
                <Icon name="share" />
                <span>{whatsAppLabel(collection.id).replace(' WhatsApp pack', ' WhatsApp').replace('Add to WhatsApp', 'WhatsApp')}</span>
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
          shownCollections.length === 0 ? (
            <div className="empty">
              <StickerMark />
              <p className="empty-title">No collections yet</p>
              <p>{EMPTY_HINTS.collections}</p>
              <button type="button" className="button primary" onClick={() => setDialog('new-collection')}>
                New collection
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
              onMenu={(id, at) => {
                const found = collections.find((c) => c.id === id);
                if (found) setQuick({ at, collection: found });
              }}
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
                    <p>{EMPTY_HINTS[view.type === 'collection' && screenKind === 'emoticons' ? 'emoticons' : view.type]}</p>
                    {(view.type === 'collection' || view.type === 'collections') && (
                      <button type="button" className="button primary" onClick={openAdd}>
                        {CATEGORY_INFO[screenKind ?? 'stickers'].add}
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
                  onInfo={() => setOpenId(sticker.id)}
                  onSend={() => void quickSend(sticker)}
                  onLongPress={(at) => setQuick({ at, sticker })}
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

      {(hasStickers || view.type === 'collections' || view.type === 'collection') && !selected && !openId && !reordering && !journeyMode && (
        <button type="button" className="fab" aria-label="Add" onClick={openAdd}>
          <Icon name="plus" />
        </button>
      )}

      {openId && (
        <ErrorBoundary key={openId} label="the details" onReset={() => setOpenId(null)}>
        <Inspector
          lib={lib}
          platform={platform}
          id={openId}
          collections={collections}
          onSend={(file, action) => void send(openId, file, action)}
          onCopyText={() => {
            const found = stickers?.find((x) => x.id === openId);
            if (found) void copyText(found);
          }}
          onMakeSticker={() => {
            const found = stickers?.find((x) => x.id === openId);
            if (found?.text) void makeSticker(found);
          }}
          onDelete={() => askRemove([openId])}
          onEdit={() => setEditId(openId)}
          onSoundFromVideo={async () => {
            const found = await lib.file(openId);
            if (!found) return;
            setOpenId(null);
            await takeSound({ name: `${found.sticker.name} (sound).m4a`, bytes: found.bytes, mime: found.sticker.mime, video: true }, undefined, true);
          }}
          onEditSound={(newId) => {
            setOpenId(newId);
            setEditId(newId);
          }}
          onSmartTags={() => setDialog('smart-tags')}
          onExport={() => setExportIds([openId])}
          onSent={() => {
            emitJourney({ type: 'shared', count: 1 });
            void lib.markUsed(openId);
          }}
          onDragged={() => void lib.markUsed(openId)}
          onClose={() => setOpenId(null)}
          notify={notify}
        />
        </ErrorBoundary>
      )}

      {(dialog === 'new-collection' || (dialog === 'rename-collection' && collection)) && (
        <Dialog
          title={dialog === 'new-collection' ? `New ${CATEGORY_LABEL[screenKind ?? 'stickers'].toLowerCase()} collection` : 'Rename collection'}
          submitLabel={dialog === 'new-collection' ? 'Create' : 'Rename'}
          onClose={() => setDialog(null)}
          onSubmit={async (data) => {
            const name = String(data.get('name'));
            if (dialog === 'rename-collection') await lib.renameCollection(collection!.id, name);
            else show({ type: 'collection', id: (await lib.createCollection(name, screenKind ?? 'stickers')).id });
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
            .filter((c) => c.id !== collection.id && kindOf(c) === kindOf(collection))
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

      {choosing && (
        <AddTargetSheet
          lib={lib}
          collections={collections}
          covers={covers ?? new Map()}
          preview={preview}
          shuffle={shuffle}
          kind={choosing.kind}
          onChoose={(choice) => {
            // Resolve now, so the file picker opens from the tap itself; the sheet plays its exit on its own.
            choosing.resolve(choice);
            choiceMade.current = true;
          }}
          onClose={() => {
            if (!choiceMade.current) choosing.resolve(null);
            choiceMade.current = false;
            setChoosing(null);
          }}
        />
      )}

      {dialog === 'emoticon' && (
        <Dialog
          title="New emoticon"
          submitLabel="Add"
          onClose={() => setDialog(null)}
          onSubmit={async (data) => {
            const text = String(data.get('text') ?? '');
            const target = emoticonTarget.current ?? undefined;
            await lib.addEmoticon(text, await renderEmoticon(text.trim()), target);
            emitJourney({ type: 'added', count: 1 });
            notify(`Added ${text.trim()}`);
            if (target) show({ type: 'collection', id: target });
          }}
        >
          <input className="field" name="text" aria-label="Emoticon" placeholder="Type or paste one, like :-)" maxLength={60} autoFocus autoComplete="off" />
          <div className="chips" role="group" aria-label="Ideas">
            {EMOTICON_IDEAS.map((idea) => (
              <button
                key={idea}
                type="button"
                className="chip"
                onClick={(event) => {
                  const box = event.currentTarget.closest('form')!.elements.namedItem('text') as HTMLInputElement;
                  box.value = idea;
                  box.focus();
                }}
              >
                {idea}
              </button>
            ))}
          </div>
        </Dialog>
      )}

      {dialog === 'add-to' && (
        <Dialog
          title="Add to collection"
          submitLabel="Add"
          onClose={() => {
            setDialog(null);
            setQuickIds(null);
          }}
          onSubmit={async (data) => {
            const name = String(data.get('name') ?? '').trim();
            const id = name ? (await lib.createCollection(name)).id : String(data.get('collection') ?? '');
            if (!id) throw new Error('Choose a collection or name a new one');
            await lib.addToCollection(id, quickIds ?? chosen);
            setQuickIds(null);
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

      {dialog === 'sync' && (
        <SyncDialog
          lib={lib}
          platform={platform}
          onReceived={(ids, source, owned) => void receivePack(ids, source, owned)}
          onClose={() => {
            setDialog(null);
            void lib.ensureHomes().catch(() => undefined);
          }}
        />
      )}

      {opening && (
        <Suspense fallback={null}>
          <PackOpening
            lib={lib}
            pack={opening.pack}
            preview={opening.preview}
            onOpened={(detail) => detail.source !== 'starter' && emitPackOpened(detail)}
            onAddToCollection={(ids) => {
              setSelected(new Set(ids));
              setOpening(null);
              setDialog('add-to');
            }}
            onClose={() => setOpening(null)}
          />
        </Suspense>
      )}

      {dialog === 'install' && <InstallDialog onClose={() => setDialog(null)} />}
      {dialog === 'smart-tags' && <SmartTagsSheet lib={lib} onClose={() => setDialog(null)} />}
      {dialog === 'smart-tags-offer' && <SmartTagsOffer onOpen={() => setDialog('smart-tags')} onClose={() => setDialog((d) => (d === 'smart-tags-offer' ? null : d))} />}
      {dialog === 'appearance' && <AppearanceSheet choice={themeChoice} onChange={changeTheme} onClose={() => setDialog(null)} />}
      {dialog === 'sound-add' && (
        <SoundAddSheet
          onClose={() => setDialog(null)}
          onFiles={(files) => {
            const target = soundTarget.current ?? undefined;
            soundTarget.current = null;
            void addPicked(fromFiles(files), target);
          }}
          onVideo={(file) => {
            const target = soundTarget.current ?? undefined;
            soundTarget.current = null;
            void file.arrayBuffer().then((buffer) => takeSound({ name: `${file.name.replace(/\.[^.]*$/, '')}.m4a`, bytes: new Uint8Array(buffer), mime: file.type || 'video/mp4', video: true }, target, true));
          }}
          onRecorded={(recording) => {
            const target = soundTarget.current ?? undefined;
            soundTarget.current = null;
            const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            void takeSound({ name: `Recording ${stamp}.m4a`, bytes: recording.bytes, mime: recording.mime }, target, true);
          }}
        />
      )}
      {dialog === 'about' && <AboutDialog updates={updates} onClose={() => setDialog(null)} />}

      {switching && (
        <>
          <div className="switcher-scrim" onClick={closeSwitcher} />
          <div className="switcher" data-leaving={leaving || undefined} style={{ '--i': Math.max(0, CATEGORIES.indexOf(screenKind ?? 'stickers')) } as CSSProperties} role="group" aria-label="Choose a category">
            <span className="switcher-pill" aria-hidden="true" />
            {CATEGORIES.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={screenKind === kind}
                onClick={() => {
                  show({ type: 'collections', kind });
                  closeSwitcher();
                }}
              >
                <Icon name={CATEGORY_INFO[kind].icon} />
                <span>{CATEGORY_LABEL[kind]}</span>
              </button>
            ))}
          </div>
        </>
      )}

      <nav className="tabbar" aria-label="Library">
        <button type="button" aria-label="Recent" aria-current={view.type === 'recent' || undefined} onClick={() => show({ type: 'recent' })}>
          <span className="tab-icon">
            <Icon name="clock" />
          </span>
        </button>
        <button type="button" aria-label="Favourites" aria-current={view.type === 'favorites' || undefined} onClick={() => show({ type: 'favorites' })}>
          <span className="tab-icon">
            <Icon name="heart" />
          </span>
        </button>
        <button
          type="button"
          aria-label="Stickers, animations, emoticons and soundbites"
          aria-haspopup="true"
          aria-expanded={switching && !leaving}
          aria-current={(!switching && activeTab === 'collections') || undefined}
          className={switching && !leaving ? 'is-open' : undefined}
          onClick={() => (switching ? closeSwitcher() : setSwitching(true))}
        >
          <span className="tab-icon">
            <Icon name="stickers" />
          </span>
        </button>
        <button type="button" aria-label="Globe" aria-current={view.type === 'journey' || undefined} onClick={() => show({ type: 'journey' })}>
          <span className="tab-icon">
            <Icon name="globe" />
          </span>
        </button>
        <button type="button" aria-expanded={menu} aria-label={pending ? 'More, update available' : 'More'} onClick={() => setMenu(true)}>
          <span className="tab-icon">
            <Icon name="more" />
            {pending && <span className="dot" />}
          </span>
        </button>
      </nav>

      {editId && editingSound && (
        <SoundEditor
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
      {editId && !editingVideo && !editingSound && editingGif === true && (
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
      {editId && !editingVideo && !editingSound && editingGif === false && (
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

      {platform.id === 'web' && <InstallBanner onMore={() => setDialog('install')} />}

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
