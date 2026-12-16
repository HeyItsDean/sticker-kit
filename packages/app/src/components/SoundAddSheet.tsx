import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { canRecord, startRecording, type Recording } from '../sound/record';

interface Props {
  /** Sound files the person picked. */
  onFiles(files: File[]): void;
  /** A video to take the sound from. */
  onVideo(file: File): void;
  /** A finished recording. */
  onRecorded(recording: { bytes: Uint8Array; mime: string }): void;
  onClose(): void;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const LIMIT = 60;

/** Add a soundbite: record it, pick a sound file, or take the sound from a video. */
export function SoundAddSheet({ onFiles, onVideo, onRecorded, onClose }: Props) {
  const [mode, setMode] = useState<'choose' | 'recording'>('choose');
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const recording = useRef<Recording | null>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const finishing = useRef(false);

  // The meter and the clock tick while recording; it stops by itself at the limit.
  useEffect(() => {
    if (mode !== 'recording') return;
    const started = Date.now();
    const timer = setInterval(() => {
      const elapsed = (Date.now() - started) / 1000;
      setSeconds(elapsed);
      setLevel(recording.current?.level() ?? 0);
      if (elapsed >= LIMIT) void finish();
    }, 80);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  useEffect(() => () => recording.current?.cancel(), []);

  const begin = async () => {
    setError('');
    try {
      recording.current = await startRecording();
      finishing.current = false;
      setSeconds(0);
      setMode('recording');
    } catch (problem) {
      setError((problem as Error).message);
    }
  };

  const finish = async () => {
    const active = recording.current;
    if (!active || finishing.current) return;
    finishing.current = true;
    recording.current = null;
    try {
      onRecorded(await active.stop());
    } catch (problem) {
      setError((problem as Error).message);
      setMode('choose');
    }
  };

  return (
    <Sheet label="Add a soundbite" kind="panel" onClose={onClose}>
      {(leave) => (
        <div className="sound-add">
          <h2 className="sheet-title">{mode === 'recording' ? 'Recording' : 'Add a soundbite'}</h2>
          {mode === 'choose' ? (
            <div className="sound-options">
              {canRecord() && (
                <button type="button" className="sound-option" onClick={() => void begin()}>
                  <Icon name="mic" />
                  <span className="sound-option-text">
                    <strong>Record</strong>
                    <small className="muted">Use the microphone</small>
                  </span>
                </button>
              )}
              <button type="button" className="sound-option" onClick={() => audioInput.current?.click()}>
                <Icon name="soundbite" />
                <span className="sound-option-text">
                  <strong>Choose a sound file</strong>
                  <small className="muted">MP3, M4A, WAV, OGG and more</small>
                </span>
              </button>
              <button type="button" className="sound-option" onClick={() => videoInput.current?.click()}>
                <Icon name="video" />
                <span className="sound-option-text">
                  <strong>Take the sound from a video</strong>
                  <small className="muted">Then pick just the part you want</small>
                </span>
              </button>
            </div>
          ) : (
            <div className="sound-recorder">
              <span className="sound-clock" role="timer" aria-label="Recording time">
                {clock(seconds)}
              </span>
              <div className="sound-meter" aria-hidden="true">
                <span style={{ width: `${Math.round(level * 100)}%` }} />
              </div>
              <button type="button" className="sound-record-button" aria-label="Stop recording" onClick={() => void finish().then(leave)}>
                <Icon name="stop" />
              </button>
              <p className="hint">Tap to stop. It opens in the editor so you can trim it.</p>
            </div>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <input
            ref={audioInput}
            type="file"
            multiple
            hidden
            data-testid="sound-files"
            accept="audio/*,.mp3,.m4a,.wav,.ogg,.oga,.opus,.aac,.flac,.weba"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length) {
                onFiles(files);
                leave();
              }
            }}
          />
          <input
            ref={videoInput}
            type="file"
            hidden
            data-testid="sound-video"
            accept="video/*,.mp4,.m4v,.webm,.mov"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                onVideo(file);
                leave();
              }
            }}
          />
        </div>
      )}
    </Sheet>
  );
}

export default SoundAddSheet;
