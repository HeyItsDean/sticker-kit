// One set of line icons, drawn on a 24 px grid with a 2 px stroke so they look alike on every platform.
const FOLDER = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z';

const PATHS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4.1-4.1',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  heart: 'M12 20S4 15.4 4 9.5A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 8 2.3C20 15.4 12 20 12 20z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  check: 'M5 13l4 4L19 7',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  folder: FOLDER,
  folderPlus: `${FOLDER}M12 11v6M9 14h6`,
  folderMinus: `${FOLDER}M9 14h6`,
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  upload: 'M12 16V5M7 9l5-5 5 5M5 20h14',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5h.01',
  refresh: 'M20 11a8 8 0 0 0-14.9-3M4 5v4h4M4 13a8 8 0 0 0 14.9 3M20 19v-4h-4',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, filled }: { name: IconName; filled?: boolean }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3 : 2}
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
