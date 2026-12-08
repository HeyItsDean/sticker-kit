import { createWebPlatform, mountStickerKit } from '@stickerkit/app';

mountStickerKit(document.getElementById('app')!, createWebPlatform('extension'));
