import { useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Library } from '@stickerkit/core';
import { MODEL_IDS, MODELS, sizeLabel, totalBytes, type ModelId } from '../autotag/registry';
import { deleteModel, getInstalled, needsUpdate, onMeteredConnection, subscribeModels } from '../autotag/store';
import { cancelDownload, cancelTagging, download, tag, useJobs } from '../autotag/jobs';
import { useAutoTagNew, useAutoTagOffer } from '../settings';
import { Dialog } from './Dialog';
import { Sheet } from './Sheet';

const useInstalled = () => useSyncExternalStore(subscribeModels, getInstalled, getInstalled);
const ALL = MODEL_IDS;

function Bar({ share, label }: { share: number; label: string }) {
  return <progress value={share} max={1} aria-label={label} style={{ width: '100%' }} />;
}

/** One model: what it does, how big, and the button for its state. */
function ModelRow({ id }: { id: ModelId }) {
  const have = useInstalled()[id];
  const jobs = useJobs();
  const info = MODELS[id];
  const busy = jobs.download?.id === id;
  const update = needsUpdate(id);
  return (
    <div className="smart-model">
      <div>
        <strong>{info.label}</strong> <span className="meta">{have ? (update ? 'Update available' : `On this device · ${sizeLabel(have.bytes)}`) : `Not downloaded · ${sizeLabel(totalBytes(info))}`}</span>
        <p className="hint">{info.about} {id === 'emoji' ? 'Optional. Without it a smaller built-in list of emoji is used.' : ''}</p>
        <p className="hint">Licence: {info.license}</p>
      </div>
      {busy ? (
        <>
          <Bar share={jobs.download!.share} label={`Downloading ${info.label}`} />
          <button type="button" className="button" onClick={cancelDownload}>
            Cancel
          </button>
        </>
      ) : (
        <div className="row">
          {(!have || update) && (
            <button type="button" className="button primary" disabled={!!jobs.download} onClick={() => void download([id])}>
              {update ? 'Update' : 'Download'}
            </button>
          )}
          {have && (
            <button type="button" className="button" disabled={!!jobs.tagging} onClick={() => void deleteModel(id)}>
              Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Settings for automatic tags: models on this device, tagging the library, tagging new stickers. */
export function SmartTagsSheet({ lib, onClose }: { lib: Library; onClose(): void }) {
  const installed = useInstalled();
  const jobs = useJobs();
  const [auto, setAuto] = useAutoTagNew();
  const stats = useLiveQuery(async () => {
    const all = await lib.list();
    return { all: all.length, todo: all.filter((s) => !s.autoBy).length };
  }, [lib]);
  const ready = !!installed.vision;
  const used = ALL.reduce((n, id) => n + (installed[id]?.bytes ?? 0), 0);
  return (
    <Sheet label="Smart tags" kind="panel" onClose={onClose}>
      <div className="appearance">
        <section>
          <h3>Smart tags</h3>
          <p className="hint">Reads each sticker on this device and gives it words (a cat, thumbs up, happy) and emoji, so you can search by either and sticker packs get their emoji. Pictures never leave your device. The helpers are downloaded only when you ask, and you can delete them any time.</p>
        </section>
        <section>
          <h3>Helpers on this device</h3>
          {ALL.map((id) => (
            <ModelRow key={id} id={id} />
          ))}
          <p className="hint">{used ? `Using ${sizeLabel(used)} of storage.` : 'Nothing downloaded yet.'}</p>
          {jobs.downloadError && (
            <p className="error" role="alert">
              {jobs.downloadError}
            </p>
          )}
        </section>
        <section>
          <h3>Tag my stickers</h3>
          {jobs.tagging ? (
            <>
              <Bar share={jobs.tagging.done / Math.max(1, jobs.tagging.total)} label="Tagging" />
              <p className="hint">
                {jobs.tagging.preparing ? 'Getting ready. The first time this takes a minute.' : `${jobs.tagging.done} of ${jobs.tagging.total}. You can close this and keep using the app.`}
              </p>
              <button type="button" className="button" onClick={cancelTagging}>
                Stop
              </button>
            </>
          ) : (
            <>
              <p className="hint">{!ready ? 'Download the picture reader first.' : stats ? `${stats.todo} of ${stats.all} stickers have not been tagged.` : ''}</p>
              <div className="row">
                <button type="button" className="button primary" disabled={!ready || !stats?.todo} onClick={async () => void tag(lib, await lib.list())}>
                  Tag the rest
                </button>
                <button type="button" className="button" disabled={!ready || !stats?.all} onClick={async () => void tag(lib, await lib.list(), true)}>
                  Tag everything again
                </button>
              </div>
            </>
          )}
          {jobs.taggingResult && <p className="hint">{jobs.taggingResult}</p>}
          <p className="hint">Tags you write yourself are never replaced. A sticker's emoji are only filled in if you have not chosen any.</p>
        </section>
        <section>
          <h3>New stickers</h3>
          <div className="chips" role="group" aria-label="Tag new stickers automatically">
            {(['on', 'off'] as const).map((id) => (
              <button key={id} type="button" className="chip" aria-pressed={auto === id} onClick={() => setAuto(id)}>
                {id === 'on' ? 'Tag as they are added' : 'Only when I ask'}
              </button>
            ))}
          </div>
        </section>
      </div>
    </Sheet>
  );
}

/** The one-time offer on first use. Declining is remembered; the setting stays in More. */
export function SmartTagsOffer({ onOpen, onClose }: { onOpen(): void; onClose(): void }) {
  const [, seen] = useAutoTagOffer();
  const size = ALL.reduce((n, id) => n + totalBytes(MODELS[id]), 0);
  const metered = onMeteredConnection();
  const done = () => {
    seen();
    onClose();
  };
  return (
    <Dialog
      title="Find stickers by what is in them?"
      submitLabel="Download"
      onClose={done}
      onSubmit={async () => {
        seen();
        void download(ALL);
        onOpen();
      }}
    >
      <p>Smart tags reads your stickers on this device and adds words and emoji to each one, so search and sticker packs work better. Nothing is uploaded.</p>
      <p className="hint">It needs a one-off download of about {sizeLabel(size)}.{metered ? ' You look to be on mobile data, so Wi-Fi is better.' : ''} You can choose later or remove it in More, Smart tags.</p>
    </Dialog>
  );
}
