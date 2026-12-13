import { useEffect, type ReactNode } from 'react';
import { useLeave } from '../hooks';

interface Props {
  label: string;
  /** "menu" sits under the More button on wide screens. "panel" is centred. Both rise from the bottom on phones. */
  kind: 'menu' | 'panel';
  /** Closes when any button inside is pressed. */
  closeOnPress?: boolean;
  onClose(): void;
  /** A function receives `leave`, which plays the exit and then closes. */
  children: ReactNode | ((leave: () => void) => ReactNode);
}

/** A layer that slides up from the bottom of a phone, with a dimmed backdrop, and plays its exit. */
export function Sheet({ label, kind, closeOnPress, onClose, children }: Props) {
  const [leaving, leave] = useLeave(onClose);

  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && leave();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [leave]);

  return (
    <>
      <div className={leaving ? 'sheet-scrim leaving' : 'sheet-scrim'} onClick={leave} />
      <div
        className={`sheet ${kind}${leaving ? ' leaving' : ''}`}
        role="dialog"
        aria-label={label}
        onClick={(event) => {
          if (closeOnPress && (event.target as HTMLElement).closest('button')) leave();
        }}
      >
        <div className="grabber" aria-hidden="true" />
        {typeof children === 'function' ? children(leave) : children}
      </div>
    </>
  );
}
