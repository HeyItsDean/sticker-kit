// How the Stickers, GIFs and Collections views pack their tiles. One choice, kept between visits, shared by all three views.
import type { IconName } from './components/Icon';

export type ViewMode = 'grid' | 'compact' | 'dense' | 'tiny' | 'list';

export const VIEW_MODES: readonly ViewMode[] = ['grid', 'compact', 'dense', 'tiny', 'list'];

export const VIEW_MODE_INFO: Record<ViewMode, { label: string; hint: string; icon: IconName }> = {
  grid: { label: 'Gallery', hint: 'Big, easy to tap', icon: 'grid' },
  compact: { label: 'Compact', hint: 'A few more on each screen', icon: 'grid' },
  dense: { label: 'Dense', hint: 'Many on each screen', icon: 'grid' },
  tiny: { label: 'Tiny', hint: 'As many as fit', icon: 'grid' },
  list: { label: 'List', hint: 'One a row, with names', icon: 'list' },
};

/** Tiles in the one-picture-per-row list are laid out by the tile itself; every other mode is a grid of squares. */
export const isList = (mode: ViewMode) => mode === 'list';

/** The class that sets the tile size in the stylesheet. Gallery needs none. */
export const densityClass = (mode: ViewMode): string => (mode === 'compact' || mode === 'dense' || mode === 'tiny' ? `is-${mode}` : '');
