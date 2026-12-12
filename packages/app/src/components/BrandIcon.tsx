import { BRAND_PATHS } from '../brandIcons';

/** A platform's glyph in the colour of the text around it. Decorative: the button around it carries the name. */
export function BrandIcon({ id }: { id: string }) {
  const path = BRAND_PATHS[id];
  if (!path) return <span className="brand-fallback" aria-hidden="true">{id.slice(0, 1).toUpperCase()}</span>;
  return (
    <svg className="brand-icon" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true" focusable="false">
      <path d={path} />
    </svg>
  );
}
