import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { exportBackup, type Library, type Sticker, type Undo, type View } from '@stickerkit/core';
import { AboutDialog } from './components/AboutDialog';
import { Dialog } from './components/Dialog';
import { WhatsAppNotice, WhatsAppSheet } from './components/WhatsAppSheet';
import { Editor } from './components/Editor';
import { Icon, StickerMark, type IconName } from './components/Icon';
import { Inspector } from './components/Inspector';
import { Sheet } from './components/Sheet';
import { DRAG_TYPE, Tile } from './components/Tile';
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
import { useUpdates } from './updates';

interface Toast {
  key: number;
  message: string;
  undo?: Undo;
  action?: { label: string; run(): void };
}

type OpenDialog = 'whatsapp' | 'new-collection' | 'rename-collection' | 'merge' | 'add-to' | 'about' | null;

const ACCEPT = 'image/png,image/apng,image/jpeg,image/gif,image/webp,.zip,application/zip';
const FIXED_VIEWS: { view: View; label: string; icon: IconName }[] = [
  { view: { type: 'all' }, label: 'All stickers', icon: 'grid' },
  { view: { type: 'favorites' }, label: 'Favourites', icon: 'heart' },
  { view: { type: 'recent' }, label: 'Recent', icon: 'clock' },
];

const EMPTY_HINTS: Record<View['type'], string> = {
  all: 'Add files, folders or a ZIP. You can also paste, or drop them anywhere here.',
  favorites: 'Open a sticker and press the heart to keep it here.',
  recent: 'Stickers you copy, share or save show up here.',
  collection: 'Add files while this collection is open, or pick stickers with Select and add them here.',
};

export function App({ lib, platform }: { lib: Library; platform: Platform }) {
  const [view, setView] = useState<View>({ type: 'all' });
  const [text, setText] = useState('');
  const query = useDeferredValue(text);
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState(false);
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

  const collections = useLiveQuery(() => lib.collections(), [lib]) ?? [];
  const stickers = useLiveQuery(() => lib.list({ view, text: query }), [lib, view, query]);
  const total = useLiveQuery(async () => (await lib.list()).length, [lib]);
  const collection = view.type === 'collection' ? collections.find((c) => c.id === view.id) : undefined;

  const notify = useCallback((message: string, undo?: Undo, action?: Toast['action']) => {
    setToast({ key: Date.now(), message, undo, action });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo || toast.action ? 10_000 : 5_000);
    return () => clearTimeout(timer);
  }, [toast]);

  const show = (next: View) => {
    setPicker(false);
    setView(next);
    setOpenId(null);
    setSelected(null);
  };

  const addPicked = useCallback(
    async (picked: Picked[], collectionId?: string, unreadable: IncomingProblem[] = []) => {
      const options = collectionId ? { collectionId } : {};
      const report = await importPicked(lib, picked, options, (done, count) =>
        setProgress(count > 1 ? `Adding ${done + 1} of ${count}` : 'Adding'),
      );
      report.skipped.push(...unreadable);
      setProgress('');
      // A new still picture can be cut out straight away. It is an offer on the message, never a question in the way.
      const first = report.added[0] ? await lib.db.stickers.get(report.added[0]) : undefined;
      notify(
        summarize(report),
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
      // Ask the browser not to clear the library when the disk runs low.
      if (report.added.length) void navigator.storage?.persist?.();
    },
    [lib, notify],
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
        setView({ type: 'all' });
        setText('');
        setOpenId(null);
        setSelected(null);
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
    else if (picker) setPicker(false);
    else if (menu) setMenu(false);
    else if (openId) setOpenId(null);
    else if (selected) setSelected(null);
    else if (view.type !== 'all') setView({ type: 'all' });
    else return false;
    return true;
  }, [dialog, editId, menu, openId, picker, selected, view]);

  useEffect(() => platform.onBack?.(back), [platform, back]);

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const typing = (event.target as HTMLElement).closest('input, textarea, dialog');
      if (event.key === '/' && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === 'Escape' && !dialog && !typing && !editId && !menu && !picker) back();
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [back, dialog]);

  const send = async (id: string, file: StickerFile, action: SendAction) => {
    try {
      const message = await platform.run(action, file);
      if (message === null) return;
      notify(message);
      await lib.markUsed(id);
    } catch (error) {
      notify(failureMessage(action, error, platform.actions(file)));
    }
  };

  const stickerFile = async (sticker: Sticker): Promise<StickerFile | null> => {
    const stored = await lib.file(sticker.id);
    if (!stored) return null;
    const { name, mime, animated, ext } = sticker;
    return { name, mime, animated, fileName: safeFileName(name, ext), bytes: stored.bytes };
  };

  const quickSend = async (sticker: Sticker) => {
    const file = await stickerFile(sticker);
    if (file) await send(sticker.id, file, platform.actions(sticker)[0]);
  };

  // Asks the library again: the grid may not have caught up with what was just typed.
  const sendFirstMatch = async (typed: string) => {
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

  const press = (sticker: Sticker) => {
    if (!selected) {
      setOpenId(sticker.id);
      return;
    }
    const next = new Set(selected);
    if (!next.delete(sticker.id)) next.add(sticker.id);
    setSelected(next);
  };

  const title = collection?.name ?? FIXED_VIEWS.find((f) => f.view.type === view.type)?.label ?? 'All stickers';
  const chosen = selected ? [...selected] : [];
  const canPickFolders = matchMedia('(pointer: fine)').matches;
  const pending = updates.pending;
  const hasStickers = (stickers?.length ?? 0) > 0;

  return (
    <div className={[openId && 'inspecting', (menu || picker) && 'sheeting', 'app'].filter(Boolean).join(' ')}>
      <nav className="sidebar" aria-label="Library">
        <h1 className="wordmark">Sticker Kit</h1>
        <ul>
          {FIXED_VIEWS.map(({ view: item, label, icon }) => (
            <li key={item.type}>
              <button type="button" aria-current={view.type === item.type || undefined} onClick={() => show(item)}>
                <Icon name={icon} />
                <span className="label">{label}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="sidebar-heading">
          <h2>Collections</h2>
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
          <label className="search">
            <Icon name="search" />
            <input
              ref={searchRef}
              type="search"
              placeholder="Search stickers"
              aria-label="Search stickers"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Type, press Enter, done: sends the first match.
                if (e.key === 'Enter') void sendFirstMatch(e.currentTarget.value);
                if (e.key === 'Escape') setText('');
              }}
            />
          </label>
          <button type="button" className="button primary add" aria-label="Add" onClick={() => filesRef.current?.click()}>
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
            Restore a backup
          </button>
          <hr />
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

      {picker && (
        <Sheet label="Collections" kind="panel" closeOnPress onClose={() => setPicker(false)}>
          <h2 className="sheet-title">Collections</h2>
          <ul className="sheet-list">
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
          {collections.length === 0 && <p className="hint sheet-empty">Collections group your stickers. Make one to start.</p>}
          <button type="button" className="button sheet-new" onClick={() => setDialog('new-collection')}>
            <Icon name="folderPlus" />
            <span>New collection</span>
          </button>
        </Sheet>
      )}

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
            {collection && (
              <>
                {platform.whatsapp && (
                  <button type="button" className="button quiet" onClick={() => setDialog('whatsapp')}>
                    WhatsApp
                  </button>
                )}
                <button type="button" className="button quiet" onClick={() => setDialog('rename-collection')}>
                  Rename
                </button>
                {collections.length > 1 && (
                  <button type="button" className="button quiet" onClick={() => setDialog('merge')}>
                    Merge
                  </button>
                )}
                <button
                  type="button"
                  className="button quiet"
                  onClick={async () => {
                    const undo = await lib.removeCollection(collection.id);
                    show({ type: 'all' });
                    notify(`Deleted the collection “${collection.name}”. Its stickers are still in your library.`, undo);
                  }}
                >
                  Delete
                </button>
              </>
            )}
            {hasStickers && !selected && (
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
          </div>
        </div>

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
                {(view.type === 'all' || view.type === 'collection') && (
                  <button type="button" className="button primary" onClick={() => filesRef.current?.click()}>
                    Add stickers
                  </button>
                )}
              </>
            )}
          </div>
        )}

        <div className="grid" key={view.type === 'collection' ? view.id : view.type}>
          {stickers?.map((sticker, index) => (
            <Tile
              key={sticker.id}
              index={index}
              lib={lib}
              sticker={sticker}
              selecting={selected !== null}
              selected={selected?.has(sticker.id) ?? false}
              current={openId === sticker.id}
              onPress={() => press(sticker)}
              onSend={() => void quickSend(sticker)}
              onNativeDrag={
                platform.startDrag ? () => void dragOut(sticker) : undefined
              }
              onDragged={() => void lib.markUsed(sticker.id)}
            />
          ))}
        </div>
      </main>

      {hasStickers && !selected && !openId && (
        <button type="button" className="fab" aria-label="Add" onClick={() => filesRef.current?.click()}>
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
          onDragged={() => void lib.markUsed(openId)}
          onClose={() => setOpenId(null)}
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

      {dialog === 'about' && <AboutDialog updates={updates} onClose={() => setDialog(null)} />}

      <nav className="tabbar" aria-label="Library">
        {FIXED_VIEWS.map(({ view: item, label, icon }) => (
          <button
            key={item.type}
            type="button"
            aria-current={view.type === item.type || undefined}
            onClick={() => show(item)}
          >
            <span className="tab-icon">
              <Icon name={icon === 'grid' ? 'stickers' : icon} />
            </span>
            <span className="tab-label">{label === 'All stickers' ? 'Stickers' : label}</span>
          </button>
        ))}
        <button type="button" aria-current={view.type === 'collection' || undefined} onClick={() => setPicker(true)}>
          <span className="tab-icon">
            <Icon name="collections" />
          </span>
          <span className="tab-label">Collections</span>
        </button>
        <button type="button" aria-expanded={menu} aria-label={pending ? 'More, update available' : 'More'} onClick={() => setMenu(true)}>
          <span className="tab-icon">
            <Icon name="more" />
            {pending && <span className="dot" />}
          </span>
          <span className="tab-label">More</span>
        </button>
      </nav>

      {editId && (
        <Editor
          lib={lib}
          id={editId}
          backRef={editorBack}
          startTool={fromAdd ? 'cutout' : undefined}
          startReplace={fromAdd}
          onSaved={(message, undo) => {
            setOpenId(null);
            notify(message, undo);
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
