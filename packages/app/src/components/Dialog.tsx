import { useEffect, useRef, useState, type ReactNode } from 'react';

interface Props {
  title: string;
  submitLabel: string;
  children: ReactNode;
  /** Return normally to close; throw to keep the dialog open and show why. */
  onSubmit(data: FormData): Promise<void>;
  onClose(): void;
}

export function Dialog({ title, submitLabel, children, onSubmit, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} aria-label={title}>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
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
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button primary">
            {submitLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
