import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { exportBackup, type Library, type Sticker, type Undo, type View } from '@stickerkit/core';
import { Dialog } from './components/Dialog';
import { Icon } from './components/Icon';
import { Inspector } from './components/Inspector';
import { DRAG_TYPE, Tile } from './components/Tile';
import { fromDrop, fromFiles, importPicked, summarize, type Picked } from './import';
import { failureMessage, reason, safeFileName, type Platform, type SendAction, type StickerFile } from './platform';

interface Toast {
  key: number;
  message: string;
  undo?: Undo;
}

type OpenDialog = 'new-collection' | 'rename-collection' | 'merge' | 'add-to' | null;

const ACCEPT = 'image/png,image/apng,image/jpeg,image/gif,image/webp,.zip,application/zip';
const FIXED_VIEWS = [
  { view: { type: 'all' } as View, label: 'All stickers' },
  { view: { type: 'favorites' } as View, label: 'Favourites' },
  { view: { type: 'recent' } as View, label: 'Recent' },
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
  const [toast, setToast] = useState<Toast | null>(null);
  const [progress, setProgress] = useState('');
  const [dropping, setDropping] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  const collections = useLiveQuery(() => lib.collections(), [lib]) ?? [];
  const stickers = useLiveQuery(() => lib.list({ view, text: query }), [lib, view, query]);
  const total = useLiveQuery(async () => (await lib.list()).length, [lib]);
  const collection = view.type === 'collection' ? collections.find((c) => c.id === view.id) : undefined;

  const notify = useCallback((message: string, undo?: Undo) => {
    setToast({ key: Date.now(), message, undo });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo ? 10_000 : 5_000);
    return () => clearTimeout(timer);
  }, [toast]);

  const show = (next: View) => {
    setView(next);
    setOpenId(null);
    setSelected(null);
  };

  const add = useCallback(
    async (picked: Picked[]) => {
      const options = view.type === 'collection' ? { collectionId: view.id } : {};
      const report = await importPicked(lib, picked, options, (done, count) =>
        setProgress(count > 1 ? `Adding ${done + 1} of ${count}` : 'Adding'),
      );
      setProgress('');
      notify(summarize(report));
      // Ask the browser not to clear the library when the disk runs low.
      if (report.added.length) void navigator.storage?.persist?.();
    },
    [lib, view, notify],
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
    if (dialog) setDialog(null);
    else if (menu) setMenu(false);
    else if (openId) setOpenId(null);
    else if (selected) setSelected(null);
    else if (view.type !== 'all') setView({ type: 'all' });
    else return false;
    return true;
  }, [dialog, menu, openId, selected, view]);

  useEffect(() => platform.onBack?.(back), [platform, back]);

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const typing = (event.target as HTMLElement).closest('input, textarea, dialog');
      if (event.key === '/' && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === 'Escape' && !dialog && !typing) back();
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

  return (
    <div className={openId ? 'app inspecting' : 'app'}>
      <nav className="sidebar" aria-label="Library">
        <h1 className="wordmark">Sticker Kit</h1>
        <ul>
          {FIXED_VIEWS.map(({ view: item, label }) => (
            <li key={item.type}>
              <button type="button" aria-current={view.type === item.type || undefined} onClick={() => show(item)}>
                {label}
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
                <span>{item.name}</span>
                <span className="count">{item.count}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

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
        <button type="button" className="button primary" aria-label="Add" onClick={() => filesRef.current?.click()}>
          <Icon name="plus" />
          <span>Add</span>
        </button>
        <div className="menu-anchor">
          <button type="button" className="icon-button" aria-label="More" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <Icon name="more" />
          </button>
          {menu && (
            <>
              <div className="menu-scrim" onClick={() => setMenu(false)} />
              <div className="menu" onClick={() => setMenu(false)}>
                {canPickFolders && (
                  <button type="button" onClick={() => folderRef.current?.click()}>
                    Add a folder
                  </button>
                )}
                <button type="button" onClick={() => void backUp()}>
                  Back up library
                </button>
                <button type="button" onClick={() => filesRef.current?.click()}>
                  Restore a backup
                </button>
                <button type="button" onClick={() => setDialog('new-collection')}>
                  New collection
                </button>
              </div>
            </>
          )}
        </div>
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
      </header>

      <main className="main">
        <div className="view-header">
          <h2>{title}</h2>
          <div className="row">
            {collection && (
              <>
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
            {!!stickers?.length && (
              <button type="button" className="button quiet" onClick={() => {
                setOpenId(null);
                setSelected(selected ? null : new Set());
              }}>
                {selected ? 'Done' : 'Select'}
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

        <div className="grid">
          {stickers?.map((sticker) => (
            <Tile
              key={sticker.id}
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

        {selected && (
          <div className="selection-bar" role="toolbar" aria-label="Selected stickers">
            <strong>{selected.size} selected</strong>
            <button type="button" className="button" disabled={!selected.size} onClick={() => setDialog('add-to')}>
              Add to collection
            </button>
            <button type="button" className="button" disabled={!selected.size} onClick={async () => {
              await lib.setFavorite(chosen, true);
              notify('Added to favourites.');
              setSelected(null);
            }}>
              Favourite
            </button>
            {collection && (
              <button type="button" className="button" disabled={!selected.size} onClick={async () => {
                const undo = await lib.removeFromCollection(collection.id, chosen);
                setSelected(null);
                notify(`Removed from “${collection.name}”.`, undo);
              }}>
                Remove from collection
              </button>
            )}
            <button type="button" className="button danger" disabled={!selected.size} onClick={() => void remove(chosen)}>
              Delete
            </button>
          </div>
        )}
      </main>

      {openId && (
        <Inspector
          lib={lib}
          platform={platform}
          id={openId}
          collections={collections}
          onSend={(file, action) => void send(openId, file, action)}
          onDelete={() => void remove([openId])}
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

      {dropping && <div className="drop-overlay">Drop to add</div>}

      <div className="toasts" role="status">
        {progress && <div className="toast">{progress}…</div>}
        {toast && !progress && (
          <div className="toast" key={toast.key}>
            <span>{toast.message}</span>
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
