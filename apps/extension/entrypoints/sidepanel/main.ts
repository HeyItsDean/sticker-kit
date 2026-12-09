import { createWebPlatform, mountStickerKit } from '@stickerkit/app';
import { readStoreManaged } from '../../lib/install';

void readStoreManaged().then((storeManaged) =>
  mountStickerKit(document.getElementById('app')!, createWebPlatform('extension', { storeManaged })),
);
