import { useEffect, useState } from 'react';
import { Dialog } from './Dialog';

/** What chats and slides are likely to put a sticker on. Fixed colours: this is a test of the sticker, not the theme. */
const BACKGROUNDS = [
  { id: 'light', label: 'Light', color: '#ffffff' },
  { id: 'dark', label: 'Dark', color: '#1e1f22' },
  { id: 'color', label: 'Colour', color: '#6d5bd0' },
] as const;

const SIZES = [128, 64] as const;

/**
 * Shows the sticker as it looks now on a light, a dark and a coloured background, big and small, because a sticker with a
 * dark outline vanishes on dark and a white fringe shows on colour. Takes a snapshot of the editor's picture when opened.
 */
export function BackgroundPreview({ canvas, onClose }: { canvas: HTMLCanvasElement | null; onClose(): void }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!canvas) return;
    let live = true;
    let made: string | undefined;
    canvas.toBlob((blob) => {
      if (!blob || !live) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    }, 'image/png');
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [canvas]);

  return (
    <Dialog title="On other backgrounds" onClose={onClose}>
      <div className="bg-preview">
        {BACKGROUNDS.map((bg) => (
          <figure key={bg.id} className="bg-card" style={{ background: bg.color }}>
            <div className="bg-sizes">
              {url &&
                SIZES.map((size) => (
                  <img key={size} src={url} alt="" width={size} height={size} style={{ width: size, height: size }} />
                ))}
            </div>
            <figcaption style={{ color: bg.id === 'light' ? '#2b2d31' : '#ffffff' }}>{bg.label}</figcaption>
          </figure>
        ))}
      </div>
      <p className="hint">Check the edges and that it stays easy to read when small.</p>
    </Dialog>
  );
}
