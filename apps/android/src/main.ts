import { mountStickerKit } from '@stickerkit/app';
import { androidPlatform, clearOutbox } from './platform';

void clearOutbox();
mountStickerKit(document.getElementById('app')!, androidPlatform);
