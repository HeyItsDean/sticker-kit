import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { LICENSES, parseEmoji, type CollectionSummary, type Library, type Undo } from '@stickerkit/core';
import { firstFrame, gifInfo } from '../gif';
import { outgoing, useReducedMotion } from '../settings';
import { makeEncoder } from '../compress/client';
import { inspectAnimation } from '../compress/frames';
import { NEUTRAL_OUTPUT } from '../compress/options';
import { NEUTRAL_GIF } from '../gifedit';
import { useLeave, useObjectUrl } from '../hooks';
import { ACTION_LABELS, safeFileName, type Platform, type SendAction, type StickerFile } from '../platform';
import { isInstalled } from '../autotag/store';
import { Icon } from './Icon';
import { ShareRow } from './ShareRow';
import { DRAG_TYPE } from './Tile';

interface Props {
  lib: Library;
  platform: Platform;
  id: string;
  collections: CollectionSummary[];
  onSend(file: StickerFile, action: SendAction): void;
  /** For an emoticon: copies the text itself. */
  onCopyText?(): void;
  /** For an emoticon: keeps a sticker copy that looks like the chip. */
  onMakeSticker?(): void;
  onDelete(): void;
  onEdit(): void;
  /** After a copy of an animation was made as a video, to open it in the video editor. */
  onEditSound?(id: string): void;
  /** For a video with sound: makes a soundbite from its sound and opens it in the soundbite editor. */
  onSoundFromVideo?(): void;
  onExport(): void;
  /** Opens the Smart tags screen, for a sticker read before the helpers are downloaded. */
  onSmartTags?(): void;
  /** Called after a sticker went out through a platform button. */
  onSent(): void;
  onDragged(): void;
  onClose(): void;
  /** Says something short, with a way back where there is one. */
  notify(message: string, undo?: Undo): void;
}

const kilobytes = (size: number) =>
  size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;

export function Inspector({ lib, platform, id, collections, onSend, onCopyText, onMakeSticker, onDelete, onEdit, onEditSound, onSoundFromVideo, onExport, onSmartTags, onSent, onDragged, onClose, notify }: Props) {
  const [leaving, leave] = useLeave(onClose);
  const record = useLiveQuery(() => lib.db.stickers.get(id), [lib, id]);
  const memberOf = useLiveQuery(() => lib.collectionsOf(id), [lib, id]) ?? [];
  // Loaded ahead of any click, so copying and sharing happen straight away.
  const [bytes, setBytes] = useState<{ id: string; data: Uint8Array }>();
  // Again whenever the picture changes, as it does when a GIF's speed is changed.
  useEffect(() => {
    void lib.file(id).then((file) => file && setBytes({ id, data: outgoing(file.bytes) }));
  }, [lib, id, record?.hash]);
  const data = bytes?.id === id ? bytes.data : undefined;
  const full = useObjectUrl(data, record?.mime ?? 'image/png');
  // People who ask for less motion see the first frame, with a button to play it.
  const calm = useReducedMotion();
  const [played, setPlayed] = useState(false);
  useEffect(() => setPlayed(false), [id]);
  const [poster, setPoster] = useState<{ id: string; bytes: Uint8Array }>();
  const holdStill = calm && !!record?.animated && !played;
  useEffect(() => {
    if (!holdStill || !data || !record) return;
    let live = true;
    void firstFrame(data, record.mime).then((bytes) => live && setPoster({ id, bytes }), () => live && setPlayed(true));
    return () => {
      live = false;
    };
  }, [holdStill, data, record?.mime, id]);
  const posterUrl = useObjectUrl(poster?.id === id ? poster.bytes : undefined, 'image/png');
  const url = holdStill ? posterUrl : full;
  const [pad, setPad] = useState<{ hash: string; bytes: Uint8Array }>();
  useEffect(() => {
    if (!record?.mime.startsWith('audio/')) return;
    let live = true;
    void lib.thumb(record.hash).then((bytes) => live && bytes && setPad({ hash: record.hash, bytes }));
    return () => {
      live = false;
    };
  }, [lib, record?.hash, record?.mime]);
  const padUrl = useObjectUrl(pad && pad.hash === record?.hash ? pad.bytes : undefined, 'image/webp');
  const [tag, setTag] = useState('');
  const [converting, setConverting] = useState(false);
  const [addingSound, setAddingSound] = useState(false);
  const [reading, setReading] = useState(false);
  useEffect(() => setTag(''), [id]);

  if (!record || record.deletedAt !== null) return null;

  const file: StickerFile | undefined = data && {
    name: record.name,
    mime: record.mime,
    animated: record.animated,
    fileName: safeFileName(record.name, record.ext),
    bytes: data,
  };
  const actions = platform.actions(record);
  const isGif = record.mime === 'image/gif' && record.animated;
    const gifFacts = isGif && data ? gifInfo(data) : null;


  // GIF and animated WebP convert to each other in one tap. The result is a copy, so the original stays.
  const isVideo = record.mime.startsWith('video/');
  const isSound = record.mime.startsWith('audio/');
  const moving = record.animated && data && !isVideo ? inspectAnimation(data) : null;
  const convertTo = moving ? (moving.kind === 'gif' ? 'webp' : 'gif') : null;
  const convert = async () => {
    if (!data || !convertTo) return;
    const label = convertTo === 'gif' ? 'GIF' : 'WebP';
    setConverting(true);
    const encoder = makeEncoder();
    try {
      const made = await encoder.animation(data, { ...NEUTRAL_GIF, out: { ...NEUTRAL_OUTPUT, format: convertTo } });
      const report = await lib.add([{ name: `${record.name} (${label})`, bytes: made.bytes }], { tags: record.tags });
      const newId = report.added[0] ?? report.existing[0];
      if (!newId) throw new Error(report.skipped[0]?.reason ?? 'Couldn’t save it');
      for (const collection of memberOf) await lib.addToCollection(collection, [newId]);
      const saved = Math.round(100 - (made.bytes.length / data.length) * 100);
      notify(
        `Added “${record.name} (${label})”, ${kilobytes(made.bytes.length)}${saved > 0 ? `, ${saved}% smaller` : ''}. The original is unchanged.`,
        report.added[0] ? async () => void (await lib.remove([newId])) : undefined,
      );
    } catch (error) {
      notify(`Couldn’t convert it: ${(error as Error).message}`);
    } finally {
      encoder.cancel();
      setConverting(false);
    }
  };

  /** Makes a silent video copy of this animation, then opens it in the video editor to add a sound. */
  const addSound = async () => {
    if (!data || !record || addingSound) return;
    setAddingSound(true);
    try {
      const { animationToVideo } = await import('../video/fromAnimation');
      const made = await animationToVideo(data);
      const report = await lib.add([{ name: `${record.name} with sound.${made.ext}`, bytes: made.bytes }], { tags: record.tags, skipHome: true });
      const newId = report.added[0] ?? report.existing[0];
      if (!newId) throw new Error(report.skipped[0]?.reason ?? 'Couldn’t save it');
      for (const collection of memberOf) await lib.addToCollection(collection, [newId]);
      await lib.ensureHomes([newId]);
      onEditSound?.(newId);
    } catch (error) {
      notify(`Couldn’t make a video from it: ${(error as Error).message}`);
    } finally {
      setAddingSound(false);
    }
  };

  const addTag = () => {
    if (!tag.trim()) return;
    void lib.setTags(id, [...record.tags, ...tag.split(',')]);
    setTag('');
  };

  return (
    <>
    <div className={leaving ? 'scrim leaving' : 'scrim'} onClick={leave} />
    <aside className={leaving ? 'inspector leaving' : 'inspector'} aria-label={`Details for ${record.name}`}>
      <div className="grabber" aria-hidden="true" />
      <button type="button" className="icon-button close" onClick={leave} aria-label="Close details">
        <Icon name="close" />
      </button>

      <div className="preview">
        {url && isVideo && !holdStill && (
          <video
            src={url}
            aria-label={record.alt || record.name}
            controls
            loop
            muted
            playsInline
            autoPlay={!holdStill}
            onPlay={() => setPlayed(true)}
          />
        )}
        {record.text && <span className="emoticon-chip big">{record.text}</span>}
        {isSound && (
          <div className="sound-preview">
            {padUrl && <img src={padUrl} alt="" draggable={false} />}
            {url && <audio src={url} controls preload="metadata" aria-label={`Play ${record.name}`} />}
          </div>
        )}
        {url && !record.text && !isSound && (!isVideo || holdStill) && (
          <img
            src={url}
            alt={record.alt || record.name}
            draggable
            onDragStart={(event) => {
              if (platform.startDrag && file) {
                event.preventDefault();
                void platform.startDrag(file).then((dropped) => dropped && onDragged());
                return;
              }
              event.dataTransfer.setData(DRAG_TYPE, id);
              event.dataTransfer.setData('DownloadURL', `${record.mime}:${file?.fileName}:${full}`);
            }}
            onDragEnd={(event) => event.dataTransfer.dropEffect !== 'none' && onDragged()}
          />
        )}
        {holdStill && (
          <button type="button" className="button quiet play-poster" onClick={() => setPlayed(true)}>
            <Icon name="play" />
            <span>Play</span>
          </button>
        )}
      </div>

      <div className="row name-row">
        <input
          key={record.id + record.name}
          className="field grow"
          aria-label="Name"
          defaultValue={record.name}
          onBlur={(e) => void lib.rename(id, e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <button
          type="button"
          className="icon-button heart"
          aria-pressed={record.favorite}
          aria-label="Favourite"
          onClick={() => void lib.setFavorite([id], !record.favorite)}
        >
          <Icon name="heart" filled={record.favorite} />
        </button>
      </div>

      <div className="row actions">
        {record.text && (
          <button type="button" className="button primary grow" onClick={onCopyText}>
            Copy text
          </button>
        )}
        {record.text && (
          <button type="button" className="button" disabled={!file} onClick={onMakeSticker}>
            Make sticker
          </button>
        )}
        {actions.map((action, index) => (
          <button
            key={action}
            type="button"
            className={index === 0 && !record.text ? 'button primary grow' : 'button'}
            disabled={!file}
            onClick={() => file && onSend(file, action)}
          >
            {ACTION_LABELS[action]}
          </button>
        ))}
        {!record.text && (
          <button
            type="button"
            className="icon-button edit-button"
            aria-label={isSound ? 'Edit soundbite' : isVideo ? 'Edit video' : record.animated ? (record.mime === 'image/gif' ? 'Edit GIF' : 'Edit animation') : 'Edit sticker'}
            title={isSound ? 'Edit soundbite' : isVideo ? 'Edit video' : record.animated ? (record.mime === 'image/gif' ? 'Edit GIF' : 'Edit animation') : 'Edit sticker'}
            disabled={!file}
            onClick={onEdit}
          >
            <Icon name="edit" />
          </button>
        )}
      </div>
      {record && <ShareRow lib={lib} device={platform} sticker={record} notify={notify} onSent={onSent} />}
      {!isVideo && !isSound && (
        <button type="button" className="button convert-button" disabled={!file} onClick={onExport}>
          <Icon name="share" />
          <span>Export for…</span>
        </button>
      )}
      {isVideo && (
        <p className="hint">
          {record.hasAudio ? 'This video has sound. ' : 'This video has no sound. '}
          Tap WhatsApp above to send it, then make the sound sticker from it in WhatsApp. Keep it short.
        </p>
      )}
      {isVideo && record.hasAudio && onSoundFromVideo && (
        <button type="button" className="button convert-button" disabled={!data} onClick={onSoundFromVideo}>
          <Icon name="soundbite" />
          <span>Make a soundbite from its sound</span>
        </button>
      )}
      {moving && onEditSound && (
        <button type="button" className="button convert-button" disabled={addingSound || !data} onClick={() => void addSound()}>
          <Icon name="sound" />
          <span>{addingSound ? 'Making a video…' : 'Add sound'}</span>
        </button>
      )}
      {moving && convertTo && (
        <button type="button" className="button convert-button" disabled={converting} onClick={() => void convert()}>
          <Icon name="refresh" />
          <span>{converting ? 'Converting…' : `Convert to ${convertTo === 'gif' ? 'GIF' : 'WebP'}`}</span>
        </button>
      )}
      {record.animated && !isVideo && actions.includes('save') && !actions.includes('copyFile') && (
        <p className="hint">This one moves. Copying a picture would freeze it, so send the file itself.</p>
      )}

      <details className="more">
        <summary>
          <span>Details</span>
          <span className="meta">
            {isSound ? `${record.durationMs !== undefined ? `${(record.durationMs / 1000).toFixed(1)} s ` : ''}${record.ext.toUpperCase()}` : `${record.width} × ${record.height} ${record.ext.toUpperCase()}`}, {kilobytes(record.size)}
          </span>
        </summary>
        <div className="more-body">
          <section>
            <h3>Tags</h3>
            <ul className="tags">
              {record.tags.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    className="tag"
                    aria-label={`Remove tag ${name}`}
                    onClick={() => void lib.setTags(id, record.tags.filter((t) => t !== name))}
                  >
                    {name}
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ul>
            <input
              className="field"
              aria-label="Add a tag"
              placeholder="Add a tag"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addTag()}
              onBlur={addTag}
            />
          </section>
          <section>
            <h3>{isSound ? 'Keywords' : 'Smart tags'}</h3>
            {isSound ? null : record.autoTags?.length ? (
              <ul className="tags" aria-label="Words found in the picture">
                {record.autoTags.map((name) => (
                  <li key={name}>
                    <button
                      type="button"
                      className="tag"
                      aria-label={`Remove ${name}`}
                      onClick={() => void lib.setMeta(id, { autoTags: record.autoTags!.filter((t) => t !== name) })}
                    >
                      {name}
                      <Icon name="close" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">{record.autoBy ? 'Nothing found, or the words were removed.' : 'Not read yet.'}</p>
            )}
            {!isSound && !!record.autoEmoji?.length && (
              <div className="chips" role="group" aria-label="Suggested emoji. Press to use up to three.">
                {record.autoEmoji.map((e) => {
                  const on = !!record.emoji?.includes(e);
                  return (
                    <button
                      key={e}
                      type="button"
                      className="chip"
                      aria-pressed={on}
                      aria-label={`${e} ${on ? 'in use' : 'suggested'}`}
                      onClick={() => void lib.setMeta(id, { emoji: on ? record.emoji!.filter((x) => x !== e) : [...(record.emoji ?? []), e].slice(0, 3) })}
                    >
                      {e}
                    </button>
                  );
                })}
              </div>
            )}
            <label className="hint" htmlFor={`kw-${id}`}>
              Keywords
            </label>
            <input
              id={`kw-${id}`}
              key={`kw-${record.id}-${record.autoTags?.join(',')}`}
              className="field"
              placeholder="Words that describe it, separated by commas"
              defaultValue={record.autoTags?.join(', ') ?? ''}
              onBlur={(e) => void lib.setMeta(id, { autoTags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <label className="hint" htmlFor={`em-${id}`}>
              Emoji (up to 3, used in packs)
            </label>
            <input
              id={`em-${id}`}
              key={`emoji-${record.id}-${record.emoji?.join('')}`}
              className="field"
              aria-label="Emoji"
              placeholder="Emoji, like 😂 🎉"
              defaultValue={record.emoji?.join(' ') ?? ''}
              onBlur={(e) => void lib.setMeta(id, { emoji: parseEmoji(e.target.value) })}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            {!isSound && (
            <button
              type="button"
              className="button"
              disabled={reading}
              onClick={async () => {
                if (!isInstalled('vision')) return onSmartTags?.();
                setReading(true);
                try {
                  const { tagSticker } = await import('../autotag/runner');
                  const { release } = await import('../autotag/client');
                  const ok = await tagSticker(lib, record, true);
                  release();
                  if (!ok) notify('This picture could not be read.');
                } catch (error) {
                  notify(`Could not read it: ${(error as Error).message}`);
                } finally {
                  setReading(false);
                }
              }}
            >
              {reading ? 'Reading…' : record.autoBy && record.autoBy !== 'unreadable' ? 'Read again' : 'Read this sticker'}
            </button>
            )}
            <p className="hint">{isSound ? 'Words that describe the sound. Searching finds them.' : 'Found on this device. Searching finds these words and emoji; pack exports use the emoji.'}</p>
          </section>
          <section className="meta-fields">
            <h3>Pack info</h3>
            <p className="hint">{isSound ? 'Shown with the soundbite when it is shared in a pack.' : 'Used when you export a pack. Emoji are needed by Signal, Telegram and WhatsApp.'}</p>
            <input
              key={`alt-${record.id}-${record.alt}`}
              className="field"
              aria-label="Description"
              placeholder="Describe it for screen readers"
              maxLength={500}
              defaultValue={record.alt ?? ''}
              onBlur={(e) => void lib.setMeta(id, { alt: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <input
              key={`author-${record.id}-${record.author}`}
              className="field"
              aria-label="Author"
              placeholder="Author"
              maxLength={120}
              defaultValue={record.author ?? ''}
              onBlur={(e) => void lib.setMeta(id, { author: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <select className="field" aria-label="Licence" value={record.license ?? ''} onChange={(e) => void lib.setMeta(id, { license: e.target.value })}>
              <option value="">Licence: not set</option>
              {LICENSES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
            <input
              key={`source-${record.id}-${record.sourceUrl}`}
              className="field"
              aria-label="Source"
              placeholder="Where it’s from (link)"
              maxLength={500}
              defaultValue={record.sourceUrl ?? ''}
              onBlur={(e) => void lib.setMeta(id, { sourceUrl: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          </section>
          {gifFacts && (
            <p className="hint">{`${gifFacts.frames} frames, ${(gifFacts.duration / 100).toFixed(1)} s, ${gifFacts.repeats === null ? 'plays once' : gifFacts.repeats === 0 ? 'repeats forever' : `plays ${gifFacts.repeats + 1} times`}`}</p>
          )}
          {collections.length > 0 && (
            <section>
              <h3>Collections</h3>
              {collections.map((collection) => (
                <label key={collection.id} className="check">
                  <input
                    type="checkbox"
                    checked={memberOf.includes(collection.id)}
                    onChange={(e) =>
                      void (e.target.checked
                        ? lib.addToCollection(collection.id, [id])
                        : lib.removeFromCollection(collection.id, [id]))
                    }
                  />
                  {collection.name}
                </label>
              ))}
            </section>
          )}
          {!record.animated && record.source && (
            <p className="hint edited-note">
              {record.recipe?.kind === 'still' ? 'Made still from a moving picture. The original is kept.' : 'Edited. The original is kept, so you can change the edit again.'}{' '}
              <button
                type="button"
                className="link"
                onClick={async () => {
                  const undo = await lib.revert(id);
                  notify(`“${record.name}” is back to the original.`, undo ?? undefined);
                }}
              >
                {record.recipe?.kind === 'still' ? 'Bring the animation back' : 'Put the original back'}
              </button>
            </p>
          )}
          <button type="button" className="button quiet danger" onClick={onDelete}>
            <Icon name="trash" />
            <span>{isSound ? 'Delete soundbite' : 'Delete sticker'}</span>
          </button>
        </div>
      </details>
    </aside>
    </>
  );
}
