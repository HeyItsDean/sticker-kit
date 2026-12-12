import { platformById } from '../platforms/profiles';
import { useShareSetting } from '../settings';
import { buttonLabel } from '../shareTargets';
import { BrandIcon } from './BrandIcon';
import { Icon } from './Icon';
import { useReorder } from './useReorder';

/** Which platform buttons the sticker details show, and in what order. Drag a row by its handle, or focus the handle and use the arrow keys. */
export function ShareSettings() {
  const [choice, setChoice] = useShareSetting();
  const sorter = useReorder(choice.order, true, (order) => setChoice({ ...choice, order }));
  const toggle = (id: string) => setChoice({ ...choice, off: choice.off.includes(id) ? choice.off.filter((x) => x !== id) : [...choice.off, id] });

  return (
    <section>
      <h3>Share buttons</h3>
      <div className="share-settings" ref={sorter.container} role="list" aria-label="Platforms to show in a sticker’s details">
        {sorter.order.map((id) => {
          const platform = platformById(id);
          if (!platform) return null;
          const on = !choice.off.includes(id);
          return (
            <div key={id} role="listitem" ref={sorter.register(id)} className={['share-setting', sorter.dragging === id && 'dragging'].filter(Boolean).join(' ')}>
              <label>
                <input type="checkbox" checked={on} onChange={() => toggle(id)} />
                <BrandIcon id={id} />
                <span>{buttonLabel(platform)}</span>
              </label>
              <button
                type="button"
                className="share-grip"
                aria-label={`Move ${buttonLabel(platform)}`}
                aria-description="Drag to move it, or use the arrow keys"
                onPointerDown={sorter.start(id)}
                onKeyDown={sorter.key(id)}
              >
                <Icon name="grip" />
              </button>
            </div>
          );
        })}
      </div>
      <p className="hint">The buttons in a sticker’s details. Tapping one makes the sticker fit that platform’s rules, then shares it. Turn off the ones you don’t use, and drag to put your favourites first.</p>
    </section>
  );
}
