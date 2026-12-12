import { useId } from 'react';
import { MODES, accentColor, deviceIsDark, ensureContrast, onColor, type Mode, type ThemeChoice } from '../theme';
import { ACCENT_PRESETS, CREDITS, DARK_THEMES, LIGHT_THEMES, findTheme, type Theme } from '../themes';
import { PREVIEW_LABELS, PREVIEW_MODES } from '../collectionPreview';
import { usePreviewSetting, useShuffle, useEmbedSetting, useMotionSetting, usePackSettings, useSvgSizeSetting, type Embed, type Motion, type SvgSizeChoice } from '../settings';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { ShareSettings } from './ShareSettings';

const MOTION_LABELS: Record<Motion, string> = { system: 'Match device', reduce: 'Reduce motion' };
const EMBED_LABELS: Record<Embed, string> = { off: 'Off', on: 'On' };
const MODE_LABELS: Record<Mode, string> = { system: 'Match device', light: 'Light', dark: 'Dark' };

interface Props {
  choice: ThemeChoice;
  onChange(change: Partial<ThemeChoice>): void;
  onClose(): void;
}

const swatchStyle = (color: string) => ({ '--swatch': color, '--on-swatch': onColor(color) }) as React.CSSProperties;

/** A theme to pick, drawn in its own colours. */
function ThemeCard({ theme, selected, onPick }: { theme: Theme; selected: boolean; onPick(): void }) {
  return (
    <button
      type="button"
      className="theme-card"
      aria-pressed={selected}
      onClick={onPick}
      style={{ '--t-sheet': theme.sheet, '--t-panel': theme.panel, '--t-ink': theme.ink, '--t-muted': theme.muted, '--t-line': theme.line, '--t-accent': theme.accent } as React.CSSProperties}
    >
      <span className="theme-preview" aria-hidden="true">
        <span className="theme-bar" />
        <span className="theme-tiles">
          <span />
          <span />
          <span />
        </span>
        <span className="theme-dot" />
      </span>
      <span className="theme-name">{theme.name}</span>
      {selected && <Icon name="check" />}
    </button>
  );
}

/** Pick a theme for light and for dark, whether to follow the device, and an accent colour. Changes show at once and are kept on this device. */
const SVG_CHOICES: SvgSizeChoice[] = ['512', '1024', '2048'];

export function AppearanceSheet({ choice, onChange, onClose }: Props) {
  const colorId = useId();
  const [motion, setMotion] = useMotionSetting();
  const [embed, setEmbed] = useEmbedSetting();
  const [packs, setPacks, packSound, setPackSound] = usePackSettings();
  const [preview, setPreview] = usePreviewSetting();
  const [, shuffle] = useShuffle();
  const [svgSize, setSvgSize] = useSvgSizeSetting();
  const active = choice.mode === 'system' ? (deviceIsDark() ? 'dark' : 'light') : choice.mode;
  const current = findTheme(active === 'dark' ? choice.dark : choice.light, active);
  const custom = /^#[0-9a-f]{6}$/i.test(choice.accent);

  /** Picking a theme uses it now, even when it is for the other scheme than the device's. */
  const pick = (theme: Theme) => {
    const slot = theme.scheme === 'light' ? { light: theme.id } : { dark: theme.id };
    const showing = choice.mode === 'system' ? (deviceIsDark() ? 'dark' : 'light') : choice.mode;
    onChange(showing === theme.scheme ? slot : { ...slot, mode: theme.scheme });
  };

  const accentOf = (id: string) => ensureContrast(accentColor(current, id), [current.sheet, current.panel, current.sunken]);

  return (
    <Sheet label="Appearance and privacy" kind="panel" onClose={onClose}>
      <div className="appearance">
        <div className="chips" role="group" aria-label="Light or dark">
          {MODES.map((id) => (
            <button key={id} type="button" className="chip" aria-pressed={choice.mode === id} onClick={() => onChange({ mode: id })}>
              {MODE_LABELS[id]}
            </button>
          ))}
        </div>

        {[
          ['Light', LIGHT_THEMES, choice.light],
          ['Dark', DARK_THEMES, choice.dark],
        ].map(([title, themes, chosen]) => (
          <section key={title as string}>
            <h3>{title as string}</h3>
            <div className="theme-grid" role="group" aria-label={`${title} themes`}>
              {(themes as Theme[]).map((theme) => (
                <ThemeCard key={theme.id} theme={theme} selected={theme.id === chosen} onPick={() => pick(theme)} />
              ))}
            </div>
          </section>
        ))}

        <section>
          <h3>Accent colour</h3>
          <div className="swatches" role="group" aria-label="Accent colour">
            <button
              type="button"
              className="swatch"
              style={swatchStyle(accentOf('theme'))}
              aria-label="Theme's own"
              title="Theme's own"
              aria-pressed={choice.accent === 'theme'}
              onClick={() => onChange({ accent: 'theme' })}
            >
              {choice.accent === 'theme' && <Icon name="check" />}
            </button>
            {ACCENT_PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="swatch"
                style={swatchStyle(accentOf(item.id))}
                aria-label={item.label}
                title={item.label}
                aria-pressed={choice.accent === item.id}
                onClick={() => onChange({ accent: item.id })}
              >
                {choice.accent === item.id && <Icon name="check" />}
              </button>
            ))}
            <label className="swatch custom" data-selected={custom} title="Your own colour" htmlFor={colorId} style={custom ? swatchStyle(accentOf(choice.accent)) : undefined}>
              <input id={colorId} type="color" aria-label="Your own colour" value={custom ? choice.accent : accentOf('theme')} onChange={(event) => onChange({ accent: event.target.value })} />
              {!custom && <Icon name="plus" />}
              {custom && <Icon name="check" />}
            </label>
          </div>
        </section>

        <section>
          <h3>Collection pictures</h3>
          <div className="chips" role="group" aria-label="Collection pictures">
            {PREVIEW_MODES.map((id) => (
              <button key={id} type="button" className="chip" aria-pressed={preview === id} onClick={() => setPreview(id)}>
                {PREVIEW_LABELS[id]}
              </button>
            ))}
            {preview === 'scatter' && (
              <button type="button" className="chip" onClick={shuffle}>
                Shuffle
              </button>
            )}
          </div>
          <p className="hint">How many stickers each collection shows. A grid is rows by columns, so 2 × 3 is two rows of three. Scatter piles them up across the folder; Shuffle deals them again.</p>
        </section>

        <ShareSettings />

        <section>
          <h3>Motion</h3>
          <div className="chips" role="group" aria-label="Motion">
            {(Object.keys(MOTION_LABELS) as Motion[]).map((id) => (
              <button key={id} type="button" className="chip" aria-pressed={motion === id} onClick={() => setMotion(id)}>
                {MOTION_LABELS[id]}
              </button>
            ))}
          </div>
          <p className="hint">Moving stickers rest on their first frame until you open them. Match device follows your phone or computer’s own setting.</p>
        </section>

        <section>
          <h3>Opening new packs</h3>
          <div className="chips" role="group" aria-label="Pack opening">
            {(['on', 'off'] as const).map((id) => (
              <button key={id} type="button" className="chip" aria-pressed={packs === id} onClick={() => setPacks(id)}>
                {id === 'on' ? 'Open as a pack' : 'Just add them'}
              </button>
            ))}
          </div>
          <div className="chips" role="group" aria-label="Pack opening sound">
            {(['off', 'on'] as const).map((id) => (
              <button key={id} type="button" className="chip" aria-pressed={packSound === id} onClick={() => setPackSound(id)}>
                {id === 'on' ? 'Sound on' : 'Silent'}
              </button>
            ))}
          </div>
          <p className="hint">Stickers sent to you arrive in a pack you tear open. Sound is off until you turn it on. Reduce motion shows the cards without the show.</p>
        </section>

        <section>
          <h3>Privacy of shared pictures</h3>
          <p className="hint">Camera, location, dates, software and hidden text are always removed from pictures and videos you add or send. The picture itself isn’t changed.</p>
          <h3>Write my tags into shared files</h3>
          <div className="chips" role="group" aria-label="Write my tags, description and creator into shared files">
            {(Object.keys(EMBED_LABELS) as Embed[]).map((id) => (
              <button key={id} type="button" className="chip" aria-pressed={embed === id} onClick={() => setEmbed(id)}>
                {EMBED_LABELS[id]}
              </button>
            ))}
          </div>
          <p className="hint">When on, the name, description, tags, emoji, creator and licence you typed for a sticker are saved inside the PNG, JPEG or WebP you share, so other apps can read them. Only what you typed. Off by default.</p>
        </section>

        <section>
          <h3>SVG drawings</h3>
          <div className="chips" role="group" aria-label="Size SVG drawings are turned into">
            {SVG_CHOICES.map((id) => (
              <button key={id} type="button" className="chip" aria-pressed={svgSize === id} onClick={() => setSvgSize(id)}>
                {id} px
              </button>
            ))}
          </div>
          <p className="hint">An SVG you add is cleaned of anything unsafe and drawn once as a see-through picture this wide or tall. Bigger is sharper and larger.</p>
        </section>

        <p className="credits">Palettes from {CREDITS.join(', ')}.</p>
      </div>
    </Sheet>
  );
}
