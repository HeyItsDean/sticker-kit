// One set of line icons, drawn on a 24 px grid with a 2 px stroke so they look alike on every platform.
const FOLDER = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z';

const PATHS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4.1-4.1',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  heart: 'M12 20S4 15.4 4 9.5A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 8 2.3C20 15.4 12 20 12 20z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  camera: 'M4 8h3l2-2h6l2 2h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  check: 'M5 13l4 4L19 7',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  gif: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM10 9l5 3-5 3z',
  palette: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.7-.8 1.5-1.7-.2-.9.4-1.8 1.4-1.8H17a4 4 0 0 0 4-4c0-5.5-4-10.5-9-10.5zM7.5 11h.01M10 7.5h.01M14.5 7.5h.01',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 8h.01',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM16 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  folder: FOLDER,
  folderPlus: `${FOLDER}M12 11v6M9 14h6`,
  folderMinus: `${FOLDER}M9 14h6`,
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  upload: 'M12 16V5M7 9l5-5 5 5M5 20h14',
  share: 'M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5h.01',
  bluetooth: 'M7 7l10 10-5 4.5v-17L17 17 7 7',
  refresh: 'M20 11a8 8 0 0 0-14.9-3M4 5v4h4M4 13a8 8 0 0 0 14.9 3M20 19v-4h-4',
  edit: 'M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4',
  cutout: 'M4 20 14 10M14 3.5l1.4 2.6 2.6 1.4-2.6 1.4L14 11.5l-1.4-2.6L10 7.5l2.6-1.4zM19 14l.8 1.4 1.4.8-1.4.8L19 18.4l-.8-1.4-1.4-.8 1.4-.8z',
  crop: 'M7 3v14h14M3 7h14v14',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  rotate: 'M20 5v5h-5M20 10a8 8 0 1 0 1 5',
  flip: 'M12 3v18M8 7 3 12l5 5zM16 7l5 5-5 5z',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  outline: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 8h8v8H8z',
  shape: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z',
  size: 'M4 14v6h6M20 10V4h-6M4 20 11 13M20 4l-7 7',
  shrink: 'M4 14h6v6M20 10h-6V4M10 14l-6 6M14 10l6-6',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.5 3.7 5.5 3.7 9S14.5 18.5 12 21c-2.5-2.5-3.7-5.5-3.7-9S9.5 5.5 12 3z',
  stickers: 'M12 21a9 9 0 1 1 9-9M21 12c-5 0-9 4-9 9 5 0 9-4 9-9z',
  play: 'M8 5v14l11-7z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  pause: 'M8 5v14M16 5v14',
  sound: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
  mute: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM16 9.5l5 5M21 9.5l-5 5',
  still: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5h.01',
  emoticon: 'M6 9h.01M6 15h.01M10.5 12h3M17 7c2 2.8 2 7.2 0 10',
  soundbite: 'M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4',
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6',
  stop: 'M7 7h10v10H7z',
  speed: 'M12 20a8 8 0 1 1 8-8M12 12l4-4M12 6v.01M6 12h.01M18 12h.01',
  video: 'M3 7h12v10H3zM15 11l6-3v8l-6-3',
  collections: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3zM3 11h18l-1.6 7a2 2 0 0 1-2 1.6H6.6a2 2 0 0 1-2-1.6z',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, filled }: { name: IconName; filled?: boolean }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={name === 'more' || name === 'grip' ? 3 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** A sticker with a lifted corner, drawn in the cut-line colour. Used where a screen has nothing to show yet. */
export function StickerMark() {
  return (
    <svg className="sticker-mark" viewBox="0 0 96 96" aria-hidden="true">
      <path
        className="sticker-mark-body"
        d="M20 10h44l22 22v44a10 10 0 0 1-10 10H20A10 10 0 0 1 10 76V20A10 10 0 0 1 20 10z"
      />
      <path className="sticker-mark-curl" d="M64 10v14a8 8 0 0 0 8 8h14z" />
      <path className="sticker-mark-smile" d="M32 54c4 10 28 10 32 0M36 40h.01M60 40h.01" />
    </svg>
  );
}
