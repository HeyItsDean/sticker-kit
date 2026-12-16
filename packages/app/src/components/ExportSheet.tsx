import { useEffect, useMemo, useRef, useState } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { qualityOf } from '../compress/qaClient';
import { outgoing } from '../settings';
import { masterOf } from '../compress/master';
import { useObjectUrl } from '../hooks';
import { reason, safeFileName, type Platform as Device, type StickerFile } from '../platform';
import { abilities, makeFor, whyNot, zipEntries, type Abilities, type Made } from '../platforms/export';
import { describeSpec, EXPORTABLE, formatName, limitLabel, PROFILES, type Platform } from '../platforms/profiles';
import { makeRunner, type Runner } from '../shrink/run';
import { buildPack } from '../packs/build';
import { checkPack, type Item } from '../packs/check';
import { browserPictures } from '../packs/pictures';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

const REMEMBER = 'stickerkit.export.platforms';
const FIRST = ['whatsapp'];
const REMEMBER_AUTHOR = 'stickerkit.pack.author';

const savedAuthor = () => {
  try {
    return localStorage.getItem(REMEMBER_AUTHOR) ?? '';
  } catch {
    return '';
  }
};

/** The compact list of what a pack will contain and what is missing. */
function Checklist({ items }: { items: Item[] }) {
  return (
    <ul className="pack-check" aria-label="Pack check">
      {items.map((item) => (
        <li key={item.text} className={`export-badge ${item.level}`}>
          <Icon name={item.level === 'pass' ? 'check' : item.level === 'warn' ? 'info' : 'close'} />
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** The platforms picked last time, so the usual choice is already made. */
function remembered(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(REMEMBER) ?? 'null');
    const ids = Array.isArray(saved) ? saved.filter((id) => EXPORTABLE.some((p) => p.id === id)) : [];
    return ids.length ? ids : FIRST;
  } catch {
    return FIRST;
  }
}

const key = (sticker: Sticker, platform: Platform) => `${sticker.id}|${platform.id}`;
const BADGE = { pass: { icon: 'check', text: 'Ready' }, warn: { icon: 'info', text: 'Check' }, fail: { icon: 'close', text: 'Misses a rule' }, skip: { icon: 'close', text: 'Can’t' } } as const;

function Row({ title, sticker, made, on, onToggle }: { title: string; sticker: Sticker; made: Made | undefined; on: boolean; onToggle(): void }) {
  const usable = !!made?.bytes;
  const url = useObjectUrl(made?.bytes ?? undefined, (made?.mime || 'image/png') as StickerFile['mime']);
  const facts = made?.report?.facts;
  const badge = made ? BADGE[made.level] : null;
  return (
    <li className={`shrink-row${usable ? '' : ' off'}`}>
      <label className="shrink-pick">
        <input type="checkbox" checked={usable && on} disabled={!usable} onChange={onToggle} aria-label={`Include ${title}`} />
        <span className="shrink-thumb">
          {url && made?.mime === 'video/webm' ? <video src={url} muted loop autoPlay playsInline aria-hidden="true" /> : url && usable && made?.ext !== 'tgs' ? <img src={url} alt="" /> : made?.ext === 'tgs' ? <span className="export-kind">TGS</span> : null}
        </span>
        <span className="shrink-text">
          <span className="label">{title}</span>
          <span className="hint">
            {facts && made?.bytes
              ? `${limitLabel(made.bytes.length)} · ${facts.width} × ${facts.height} · ${formatName(facts.format)}${facts.animated ? ` · ${(facts.durationMs / 1000).toFixed(1)} s` : ''}`
              : made
                ? ''
                : `${sticker.name}…`}
          </span>
          {made?.info && <span className="hint">{made.info}</span>}
          {made?.advice?.map((a) => (
            <span key={a.id} className="hint advice">
              <Icon name="info" />
              <span>
                {a.found}. {a.fix}.
              </span>
            </span>
          ))}
          {made && (
            <span className={`export-badge ${made.level}`}>
              <Icon name={badge!.icon} />
              <span>{made.level === 'pass' ? (made.untouched ? 'Ready, as it is' : 'Ready') : `${badge!.text}: ${made.note}`}</span>
            </span>
          )}
        </span>
      </label>
    </li>
  );
}

function Details({ platforms }: { platforms: Platform[] }) {
  return (
    <details className="shrink-more export-details">
      <summary>Details</summary>
      {platforms.map((p) => (
        <section key={p.id}>
          <strong>{p.label}</strong>
          {(
            [
              ['Still', p.static],
              ['Moving', p.animated],
            ] as const
          ).map(([name, spec]) =>
            spec ? (
              <p className="hint" key={name}>
                <span>{name}: </span>
                {spec.supported === false ? spec.unsupportedReason : describeSpec(spec).join(' · ')}
              </p>
            ) : null,
          )}
          <p className="hint">
            {p.sources?.map((s, i) => (
              <span key={s.url}>
                {i > 0 && ', '}
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.label}
                </a>
              </span>
            ))}
            {p.sources?.length ? '. ' : ''}Checked {PROFILES.verified}.
          </p>
        </section>
      ))}
    </details>
  );
}

/**
 * Sends stickers to platforms: pick where, it converts and squeezes each one to that platform's rules, checks the result,
 * and then saves or shares the files (one file as it is, several in a zip with a folder for each platform).
 */
export function ExportSheet({ lib, ids, device, packName, onClose, onDone }: { lib: Library; ids: string[]; device: Device; /** Set when this comes from a collection: the pack is named after it. */ packName?: string; onClose(): void; onDone(message: string): void }) {
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [picked, setPicked] = useState<string[]>(remembered);
  const [phase, setPhase] = useState<'pick' | 'running' | 'review'>('pick');
  const [made, setMade] = useState<Map<string, Made>>(new Map());
  const [off, setOff] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  // A pack bundle instead of a plain zip: on for a collection, off for a single sticker unless asked for.
  const [asPack, setAsPack] = useState(!!packName || ids.length > 1);
  const [title, setTitle] = useState(packName ?? 'My stickers');
  const [author, setAuthor] = useState(savedAuthor);
  const runner = useRef<Runner | null>(null);
  // What this device can do (video needs a VP9 encoder) and which stickers came from a Lottie animation.
  const [can, setCan] = useState<Abilities | null>(null);
  const [vectors, setVectors] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    void abilities().then((found) => live && setCan(found));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    void lib.db.stickers.bulkGet(ids).then((found) => live && setStickers(found.filter((s): s is Sticker => !!s && s.deletedAt === null && !s.mime.startsWith('video/') && !s.mime.startsWith('audio/'))));
    return () => {
      live = false;
      runner.current?.stop();
    };
  }, [lib, ids]);

  useEffect(() => {
    let live = true;
    void Promise.all(stickers.map(async (s) => ((await lib.vectorOf(s.id)) ? s.id : null))).then((found) => live && setVectors(new Set(found.filter((x): x is string => !!x))));
    return () => {
      live = false;
    };
  }, [lib, stickers]);

  const chosen = useMemo(() => EXPORTABLE.filter((p) => picked.includes(p.id)), [picked]);
  const count = stickers.length;
  const moving = stickers.some((s) => s.animated);
  const still = stickers.some((s) => !s.animated);
  const toggle = (id: string) => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  // Say now, before any work, what a chosen platform can't take.
  const warnings = chosen.flatMap((p) => {
    const lines: string[] = [];
    if (moving) {
      const why = whyNot(p, true, can, stickers.filter((s) => s.animated).every((s) => vectors.has(s.id)));
      if (why) lines.push(`${p.label}: ${why}${still ? ' (moving ones only)' : ''}`);
    }
    if (still) {
      const why = whyNot(p, false);
      if (why) lines.push(`${p.label}: ${why}${moving ? ' (still ones only)' : ''}`);
    }
    return lines;
  });

  const check = useMemo(
    () => (asPack ? checkPack(stickers, chosen, { author, made: phase === 'review' ? made : undefined, keyOf: key }) : []),
    [asPack, stickers, chosen, author, phase, made],
  );

  const begin = async () => {
    setProblem('');
    setMade(new Map());
    setOff(new Set());
    setPhase('running');
    try {
      localStorage.setItem(REMEMBER, JSON.stringify(picked));
    } catch {
      // Not remembering is fine.
    }
    const r = (runner.current = makeRunner());
    for (const sticker of stickers) {
      try {
        // From the untouched original when the sticker was only ever compressed, so nothing is squeezed twice.
        const file = await masterOf(lib, sticker);
        if (!file) throw new Error('Not in your library any more');
        const lottie = (await lib.vectorOf(sticker.id)) ?? undefined;
        for (const platform of chosen) {
          const result = await makeFor({ name: sticker.name, bytes: file.bytes, animated: file.animated || sticker.animated, lottie }, platform, (bytes, animated, target, choices) => r.run(bytes, animated, target, choices), qualityOf);
          setMade((map) => new Map(map).set(key(sticker, platform), result));
          if (result.level === 'fail' || result.level === 'skip') setOff((set) => new Set(set).add(key(sticker, platform)));
        }
      } catch (error) {
        if ((error as Error).message === 'Stopped') break;
        setProblem(`Couldn’t read ${sticker.name}: ${reason(error)}.`);
      }
    }
    setPhase('review');
  };

  const entries = chosen.flatMap((platform) =>
    stickers.flatMap((sticker) => {
      const m = made.get(key(sticker, platform));
      return m?.bytes && !off.has(key(sticker, platform)) ? [{ platform, sticker, made: m, fileName: safeFileName(sticker.name, m.ext) }] : [];
    }),
  );
  const ready = [...made.values()].filter((m) => m.level === 'pass').length;
  const total = chosen.length * count;

  const finish = async (action: 'save' | 'share') => {
    setBusy(true);
    setProblem('');
    try {
      let message: string | null;
      if (asPack) {
        try {
          localStorage.setItem(REMEMBER_AUTHOR, author.trim());
        } catch {
          // Not remembering is fine.
        }
        const items = await Promise.all(
          stickers.map(async (sticker) => ({
            sticker,
            file: outgoing((await lib.file(sticker.id))!.bytes, sticker),
            made: new Map(chosen.flatMap((p) => (off.has(key(sticker, p)) ? [] : [[p.id, made.get(key(sticker, p))!] as const])).filter(([, m]) => !!m)),
          })),
        );
        const name = title.trim() || 'My stickers';
        const result = await buildPack(
          { id: `sk-${name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'pack'}-${Date.now().toString(36)}`, title: name, author: author.trim(), language: navigator.language?.split('-')[0] || 'en' },
          items,
          chosen,
          browserPictures,
        );
        message = await device.saveFile(`${safeFileName(name, 'zip').replace(/\.zip$/, '')} pack.zip`, result.bytes, 'application/zip');
      } else if (entries.length === 1) {
        const [only] = entries;
        const file: StickerFile = { name: only.sticker.name, mime: only.made.mime as StickerFile['mime'], animated: only.sticker.animated, fileName: only.fileName, bytes: only.made.bytes! };
        message = await device.run(action, file);
      } else {
        const zip = zipEntries(entries.map((e) => ({ folder: e.platform.label, fileName: e.fileName, bytes: e.made.bytes! })));
        message = await device.saveFile('StickerKit export.zip', zip, 'application/zip');
      }
      if (message === null) return setBusy(false);
      onClose();
      onDone(message);
    } catch (error) {
      setProblem(`Couldn’t ${action === 'share' ? 'share' : 'save'} them: ${reason(error)}.`);
      setBusy(false);
    }
  };

  const canShare = !asPack && entries.length === 1 && device.actions({ name: '', mime: entries[0].made.mime as StickerFile['mime'], animated: entries[0].sticker.animated }).includes('share');
  const rows = (platform: Platform) => stickers.map((sticker) => ({ sticker, made: made.get(key(sticker, platform)) }));

  return (
    <Sheet label="Export for…" kind="panel" onClose={onClose}>
      <h2 className="sheet-title">Export for…</h2>

      {phase === 'pick' && (
        <>
          <p className="hint">
            {count} {count === 1 ? 'sticker' : 'stickers'}. Pick where {count === 1 ? 'it’s' : 'they’re'} going. Each gets its own file, made to fit.
          </p>
          <div className="chips" role="group" aria-label="Platforms">
            {EXPORTABLE.map((p) => (
              <button key={p.id} type="button" className="chip" aria-pressed={picked.includes(p.id)} onClick={() => toggle(p.id)}>
                {p.label}
              </button>
            ))}
          </div>
          {chosen.length === 1 && <p className="hint">{chosen[0].note}</p>}
          {chosen.length > 1 && <p className="hint">{chosen.length} platforms. You’ll get a zip with a folder for each.</p>}
          {chosen.length > 0 && <Details platforms={chosen} />}
          {count > 1 || packName ? (
            <>
              <label className="check pack-toggle">
                <input type="checkbox" checked={asPack} onChange={(e) => setAsPack(e.target.checked)} />
                Make it a pack (manifest, licence, how to import)
              </label>
              {asPack && (
                <>
                  <div className="pack-fields">
                    <input className="field" aria-label="Pack title" placeholder="Pack title" value={title} onChange={(e) => setTitle(e.target.value)} />
                    <input className="field" aria-label="Author" placeholder="Author" value={author} onChange={(e) => setAuthor(e.target.value)} autoComplete="name" />
                  </div>
                  <Checklist items={check} />
                </>
              )}
            </>
          ) : null}
          {warnings.map((line) => (
            <p key={line} className="hint wa-warning">
              {line}
            </p>
          ))}
          <button type="button" className="button primary shrink-go" disabled={!count || !chosen.length} onClick={() => void begin()}>
            <Icon name="share" />
            <span>{chosen.length > 1 ? `Make for ${chosen.length} platforms` : chosen.length ? `Make for ${chosen[0].label}` : 'Pick a platform'}</span>
          </button>
          <p className="hint">Nothing in your library changes. You’ll see each result first. A sticker you only compressed before is made from its untouched original, so nothing is squeezed twice.</p>
        </>
      )}

      {phase === 'running' && (
        <>
          <p className="hint" role="status">
            Working on {Math.min(made.size + 1, total)} of {total}… It works in the background.
          </p>
          <progress className="shrink-bar" max={total} value={made.size} aria-label="Progress" />
          <button type="button" className="button" onClick={() => runner.current?.stop()}>
            Stop
          </button>
        </>
      )}

      {phase === 'review' && (
        <>
          <p role="status">{made.size === 0 ? 'Nothing was made.' : `${ready} of ${made.size} ready to use.${entries.length < made.size ? ` ${entries.length} selected.` : ''}`}</p>
          <div className="export-results">
            {chosen.map((platform) => (
              <section key={platform.id}>
                {count > 1 && <h3 className="export-group">{platform.label}</h3>}
                <ul className="export-list">
                  {rows(platform).map(({ sticker, made: m }) => (
                    <Row
                      key={sticker.id}
                      title={count === 1 ? platform.label : sticker.name}
                      sticker={sticker}
                      made={m}
                      on={!off.has(key(sticker, platform))}
                      onToggle={() =>
                        setOff((set) => {
                          const next = new Set(set);
                          if (!next.delete(key(sticker, platform))) next.add(key(sticker, platform));
                          return next;
                        })
                      }
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
          {asPack && <Checklist items={check} />}
          {problem && (
            <p className="hint wa-warning" role="alert">
              {problem}
            </p>
          )}
          <div className="tools-row">
            <button type="button" className="button" onClick={() => setPhase('pick')}>
              Change platforms
            </button>
            {canShare && (
              <button type="button" className="button" disabled={busy} onClick={() => void finish('share')}>
                Share
              </button>
            )}
            <button type="button" className="button primary" disabled={!entries.length || busy} onClick={() => void finish('save')}>
              {busy ? 'Saving…' : asPack ? 'Save pack' : entries.length > 1 ? `Save ${entries.length} in a zip` : 'Save file'}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
