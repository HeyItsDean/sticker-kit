import { useEffect, useRef, useState } from 'react';
import { codeFromPayload } from '../sync/code';
import { readQr } from '../sync/qr';

interface Props {
  /** Called once, with the plain code, when a Sticker Kit QR code is read. */
  onCode(code: string): void;
}

const problems: Record<string, string> = {
  NotAllowedError: 'The camera is blocked. Allow camera access for Sticker Kit, or type the code instead.',
  NotFoundError: 'No camera found. Type the code instead.',
};

/** The camera, looking for a pairing QR code. Stops the camera when it goes away. */
export function QrScanner({ onCode }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canvas = document.createElement('canvas');

    const look = async () => {
      const el = video.current;
      if (stopped || !el) return;
      if (el.readyState >= el.HAVE_CURRENT_DATA && el.videoWidth > 0) {
        // A smaller picture is much quicker to search, and a QR code on a screen is big in the frame.
        const scale = Math.min(1, 640 / el.videoWidth);
        canvas.width = Math.round(el.videoWidth * scale);
        canvas.height = Math.round(el.videoHeight * scale);
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
        const code = codeFromPayload((await readQr(ctx.getImageData(0, 0, canvas.width, canvas.height))) ?? '');
        if (code && !stopped) {
          stopped = true;
          return onCode(code);
        }
      }
      timer = setTimeout(look, 150);
    };

    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const el = video.current!;
        el.srcObject = s;
        void el.play().catch(() => undefined);
        void look();
      })
      .catch((error: Error) => setProblem(problems[error.name] ?? 'The camera could not be started. Type the code instead.'));
    if (!navigator.mediaDevices) setProblem('This device cannot use the camera here. Type the code instead.');

    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  if (problem) return <p className="error" role="alert">{problem}</p>;
  return <video ref={video} className="scanner" muted playsInline aria-label="Camera, looking for the code on the other device" />;
}
