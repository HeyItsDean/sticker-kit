import { useEffect, useRef, useState, type ReactNode } from 'react';

interface Props {
  title: string;
  /** Leave out for a dialog that only informs: it then has a single Done button. */
  submitLabel?: string;
  children: ReactNode;
  /** Return normally to close; throw to keep the dialog open and show why. */
  onSubmit?(data: FormData): Promise<void>;
  /** The confirming button is red: for deleting. */
  danger?: boolean;
  onClose(): void;
}

export function Dialog({ title, submitLabel, children, onSubmit, onClose, danger }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="dialog"
      onClose={onClose}
      aria-label={title}
      // A press on the dimmed area around the box closes it.
      onClick={(event) => event.target === ref.current && onClose()}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!onSubmit) return onClose();
          try {
            await onSubmit(new FormData(event.currentTarget));
            onClose();
          } catch (problem) {
            setError((problem as Error).message);
          }
        }}
      >
        <h2>{title}</h2>
        {children}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row end">
          {submitLabel && (
            <button type="button" className="button" onClick={onClose}>
              Cancel
            </button>
          )}
          <button type="submit" className={danger ? 'button primary danger-fill' : 'button primary'}>
            {submitLabel ?? 'Done'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
