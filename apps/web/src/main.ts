import { createWebPlatform, mountStickerKit, type PlatformWhatsApp } from '@stickerkit/app';

const platform = createWebPlatform('web');

// The browser can't hand packs to WhatsApp. A test page can stand in for the phone by defining this before the app loads.
const stand_in = (window as unknown as { __stickerKitWhatsApp?: PlatformWhatsApp }).__stickerKitWhatsApp;
if (stand_in) platform.whatsapp = stand_in;

mountStickerKit(document.getElementById('app')!, platform);
