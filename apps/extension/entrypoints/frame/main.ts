// The same app as the side panel, drawn inside the frame the content script puts on a web page.
import { createWebPlatform, mountStickerKit } from '@stickerkit/app';
import { readStoreManaged } from '../../lib/install';

void readStoreManaged().then((storeManaged) =>
  mountStickerKit(document.getElementById('app')!, createWebPlatform('extension', { storeManaged })),
);

// Tell the frame around us which colours the app is wearing, so its title bar always matches the theme.
const NAMES = ['--sheet', '--panel', '--ink', '--muted', '--line', '--cut', '--on-cut'] as const;
function announceTheme() {
  const style = getComputedStyle(document.documentElement);
  const colors = Object.fromEntries(NAMES.map((name) => [name, style.getPropertyValue(name).trim()]));
  parent.postMessage({ source: 'sticker-kit', type: 'theme', colors, scheme: style.colorScheme }, '*');
}
new MutationObserver(announceTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
addEventListener('load', announceTheme);
announceTheme();
