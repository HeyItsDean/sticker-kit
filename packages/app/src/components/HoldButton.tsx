import type { ButtonHTMLAttributes } from 'react';
import { useHold, type Point } from './useHold';

/** A button that also opens a quick action menu when held down or right-clicked. */
export function HoldButton({ onHold, ...rest }: { onHold(at: Point): void } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const { props } = useHold((at) => onHold(at));
  return <button type="button" aria-haspopup="menu" {...rest} {...props} />;
}
