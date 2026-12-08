import { mountStickerKit } from '@stickerkit/app';
import { desktopPlatform } from './platform';

mountStickerKit(document.getElementById('app')!, desktopPlatform);
