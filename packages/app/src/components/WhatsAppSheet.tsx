import { useLiveQuery } from 'dexie-react-hooks';
import type { Library, Undo } from '@stickerkit/core';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { PlatformWhatsApp } from '../platform';
import { reason } from '../platform';
import { describeStill, makeStill } from '../still';
import { packStamp, planPacks, writePack, type PackPlan } from '../whatsapp';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

const PUBLISHER_KEY = 'sticker-kit.publisher';
const SENT_KEY = 'sticker-kit.whatsapp-sent';

const read = <T,>(key: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '') as T;
  } catch {
    return fallback;
  }
};
const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not kept this time. The pack still works.
  }
};

// What was sent and who it is from live outside any one component, so the sheet and the notice always agree.
const memory = { sent: read<Record<string, string>>(SENT_KEY, {}), publisher: read(PUBLISHER_KEY, 'Sticker Kit') };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const changed = () => listeners.forEach((listener) => listener());
const getSent = () => memory.sent;
const getPublisher = () => memory.publisher;

/** True once a pack from this collection has been given to WhatsApp, so menus can say Update instead of Add. */
export const packSent = (collectionId: string) => Object.keys(memory.sent).some((id) => id.startsWith(`sk-${collectionId.replace(/[^A-Za-z0-9_-]/g, '_')}-`));
export const whatsAppLabel = (collectionId: string) => (packSent(collectionId) ? 'Update WhatsApp pack' : 'Add to WhatsApp');

/** Where Sticker Kit is running, in words, for saying why it can or can't add a pack. */
export function describeHere(id: string): string {
  const phone = /android/i.test(navigator.userAgent);
  const iphone = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const installed = matchMedia('(display-mode: standalone)').matches;
  if (id === 'desktop') return 'You’re using the desktop app.';
  if (id === 'extension') return 'You’re using the browser extension.';
  if (iphone) return installed ? 'You’re using the installed web app on iPhone.' : 'You’re using the web app on iPhone.';
  if (phone) return installed ? 'You’re using the installed web app (PWA) on Android, not the Android app.' : 'You’re using the web app in your Android browser, not the Android app.';
  return 'You’re using the web app on a computer.';
}

interface Collection {
  id: string;
  name: string;
}

/** What the person has done with a collection's WhatsApp packs, and whether they have fallen behind it. */
export function useWhatsApp(lib: Library, wa: PlatformWhatsApp, collection: Collection, notify: (message: string, undo?: Undo) => void) {
  const members = useLiveQuery(() => lib.list({ view: { type: 'collection', id: collection.id } }), [lib, collection.id]);
  const publisher = useSyncExternalStore(subscribe, getPublisher);
  const sent = useSyncExternalStore(subscribe, getSent);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const moving = useMemo(() => (members ?? []).filter((s) => s.animated).map((s) => s.id), [members]);

  /** Makes the collection's moving stickers still, so they can join the pack. The pack then shows as changed. */
  const makeAllStill = async () => {
    if (busy) return;
    setBusy('Making still');
    try {
      const report = await makeStill(lib, moving, (done, total) => setBusy(`Making still ${Math.min(done + 1, total)} of ${total}`));
      notify(describeStill(report), report.changed ? report.undo : undefined);
    } catch (error) {
      setProblem(`Couldn’t make them still: ${reason(error)}.`);
    } finally {
      setBusy('');
    }
  };

  const plans = useMemo(() => planPacks(collection, members ?? []), [collection, members]);
  const setPublisher = (value: string) => {
    memory.publisher = value;
    write(PUBLISHER_KEY, value);
    changed();
  };

  /** 'new': not given to WhatsApp yet. 'current': WhatsApp has what is here. 'changed': the collection has moved on since. */
  const status = (plan: PackPlan): 'new' | 'current' | 'changed' => {
    const was = sent[plan.id];
    if (!was) return 'new';
    return was === packStamp(plan, publisher.trim() || 'Sticker Kit') ? 'current' : 'changed';
  };

  const send = useCallback(
    async (plan: PackPlan) => {
      if (busy) return;
      setProblem('');
      try {
        const manifest = await writePack(wa, lib, plan, collection.id, publisher, (done, total) => setBusy(`Preparing ${Math.min(done + 1, total)} of ${total}`));
        setBusy('Opening WhatsApp');
        const result = await wa.add(plan.id, plan.name);
        if (result.status === 'added') {
          memory.sent = { ...memory.sent, [plan.id]: manifest.stamp };
          write(SENT_KEY, memory.sent);
          changed();
          notify(`“${plan.name}” is in WhatsApp.`);
        } else if (result.status === 'not-installed') {
          setProblem('WhatsApp isn’t installed on this phone.');
        } else if (result.status === 'error') {
          setProblem(`WhatsApp couldn’t take the pack: ${result.error ?? 'unknown problem'}.`);
        }
      } catch (error) {
        setProblem(`Couldn’t make the pack: ${reason(error)}.`);
      } finally {
        setBusy('');
      }
    },
    [busy, wa, lib, collection.id, publisher, notify],
  );

  return { plans, publisher, setPublisher, status, send, busy, problem, ready: members !== undefined, moving, makeAllStill };
}

const STATUS_TEXT = { new: 'Not in WhatsApp yet', current: 'Up to date in WhatsApp', changed: 'Has changes WhatsApp doesn’t have' } as const;

export function WhatsAppSheet({ lib, wa, collection, onClose, notify }: { lib: Library; wa: PlatformWhatsApp; collection: Collection; onClose(): void; notify(message: string, undo?: Undo): void }) {
  const { plans, publisher, setPublisher, status, send, busy, problem, ready, moving, makeAllStill } = useWhatsApp(lib, wa, collection, notify);
  const [installed, setInstalled] = useState(true);
  useEffect(() => {
    void wa.installed().then(setInstalled, () => setInstalled(true));
  }, [wa]);

  return (
    <Sheet label="WhatsApp stickers" kind="panel" onClose={onClose}>
      <h2 className="sheet-title">WhatsApp stickers</h2>
      <p className="hint">Turns “{collection.name}” into a sticker pack in WhatsApp. When you add more stickers here, come back and update it.</p>

      {!installed && <p className="hint wa-warning">WhatsApp isn’t installed on this phone.</p>}

      <label className="wa-publisher">
        <span>Shown as the pack’s author</span>
        <input className="field" value={publisher} maxLength={60} onChange={(e) => setPublisher(e.target.value)} placeholder="Sticker Kit" />
      </label>

      {ready && plans.tooFew && <p className="hint">A pack needs at least 3 still stickers. Add a few more to this collection.</p>}

      <ul className="wa-packs">
        {plans.packs.map((plan) => {
          const state = status(plan);
          return (
            <li key={plan.id}>
              <div className="wa-pack">
                <span className="label">{plan.name}</span>
                <span className="hint">
                  {plan.stickers.length} stickers · {STATUS_TEXT[state]}
                </span>
              </div>
              <button type="button" className="button" disabled={!!busy || !installed} onClick={() => void send(plan)}>
                <Icon name="share" />
                <span>{busy || (state === 'new' ? 'Add' : state === 'changed' ? 'Update' : 'Add again')}</span>
              </button>
            </li>
          );
        })}
      </ul>

      {plans.packs.length > 1 && <p className="hint">WhatsApp packs hold up to 30 stickers, so this collection is split into {plans.packs.length} packs.</p>}
      {plans.animated > 0 && (
        <>
          <p className="hint">
            {plans.animated === 1 ? '1 moving sticker is' : `${plans.animated} moving stickers are`} left out. WhatsApp keeps moving and still packs apart, and Sticker Kit makes still ones.
          </p>
          <button type="button" className="button" disabled={!!busy} onClick={() => void makeAllStill()}>
            <Icon name="still" />
            <span>Make {moving.length === 1 ? 'it' : `${moving.length} of them`} still and add {moving.length === 1 ? 'it' : 'them'} to the pack</span>
          </button>
        </>
      )}
      {problem && (
        <p className="hint wa-warning" role="alert">
          {problem}
        </p>
      )}
    </Sheet>
  );
}

/** A line under a collection's title when its WhatsApp pack has fallen behind the collection. */
export function WhatsAppNotice({ lib, wa, collection, notify }: { lib: Library; wa: PlatformWhatsApp; collection: Collection; notify(message: string, undo?: Undo): void }) {
  const { plans, status, send, busy } = useWhatsApp(lib, wa, collection, notify);
  const behind = plans.packs.filter((plan) => status(plan) === 'changed');
  if (!behind.length) return null;
  return (
    <section className="notice" aria-label="WhatsApp pack out of date">
      <span className="grow">{behind.length === 1 ? `“${behind[0].name}” has changes WhatsApp doesn’t have yet.` : 'Some WhatsApp packs have changes WhatsApp doesn’t have yet.'}</span>
      <button type="button" className="button" disabled={!!busy} onClick={() => void send(behind[0])}>
        {busy || 'Update in WhatsApp'}
      </button>
    </section>
  );
}

/** Where the app can't hand a pack to WhatsApp itself (browsers, desktop, iPhone): says so plainly and offers what does work. */
export function WhatsAppWebSheet({ here, collectionName, onExport, onShareZip, onClose }: { here: string; collectionName: string; onExport(): void; onShareZip(): void; onClose(): void }) {
  return (
    <Sheet label="WhatsApp stickers" kind="panel" onClose={onClose}>
      <h2 className="sheet-title">WhatsApp stickers</h2>
      <p className="hint">
        <strong>{here}</strong> A web page can’t put a sticker pack into WhatsApp. Only the Sticker Kit Android app can add “{collectionName}” to WhatsApp, and update it later when the collection changes.
      </p>
      <p className="hint">Here, you can make a WhatsApp-ready pack (512 × 512 stickers, an icon and contents.json) and open it in a sticker-pack importer app, or send the ZIP to your Android phone and add it there.</p>
      <button type="button" className="button" onClick={() => { onClose(); onExport(); }}>
        <Icon name="share" />
        <span>Make a WhatsApp pack</span>
      </button>
      <button type="button" className="button" onClick={() => { onClose(); onShareZip(); }}>
        <Icon name="download" />
        <span>Share the collection as a ZIP</span>
      </button>
      <p className="hint">On iPhone, WhatsApp only accepts packs through apps built for it, so use a sticker-pack importer from the App Store, or save single stickers to Photos and use Add Sticker in WhatsApp.</p>
    </Sheet>
  );
}
