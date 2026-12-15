// What a person does with a pack's files on each platform. Short, in the order they tap. Sticker Kit can't add a pack to
// these apps for them (that needs an account or a bot), so the bundle is ready to import and this says how.

export const HOW_TO: Record<string, { title: string; steps: string[] }> = {
  whatsapp: {
    title: 'WhatsApp',
    steps: [
      'Each folder here is one pack: 3 to 30 stickers, all still or all moving, with its icon (tray.png) and contents.json.',
      'Use a sticker-pack importer app that reads the WhatsApp format (search “sticker maker” in your app store), or the open-source starter kit at github.com/WhatsApp/stickers, and point it at a pack folder.',
      'In Sticker Kit on Android you can skip this: open the collection, then Add pack to… > WhatsApp.',
    ],
  },
  signal: {
    title: 'Signal',
    steps: [
      'Open Signal Desktop, then File > Create/Upload Sticker Pack.',
      'Drop in the pictures from this folder. Signal asks for one emoji for each; pack.json lists the ones to use, in order.',
      'Choose the cover (the first one is suggested), add the title and author from pack.json, then Upload.',
      'You get a link to share. People add it from the link or from Signal’s sticker picker.',
    ],
  },
  telegram: {
    title: 'Telegram',
    steps: [
      'Open the @Stickers bot in Telegram and send /newpack.',
      'Choose the kind (static or video), give the pack a name, then send the pictures from this folder one at a time, as files.',
      'After each one the bot asks for an emoji; stickers.json lists the ones to use. Send /publish when done and pick a short link.',
      'Telegram can also import a whole folder from another app through its import feature.',
    ],
  },
  discord: { title: 'Discord', steps: ['Server Settings > Stickers > Upload Sticker, then pick a file from this folder and give it a name and a related emoji. Servers have a limited number of slots.'] },
  slack: { title: 'Slack', steps: ['Slack takes custom emoji, not stickers: Customize workspace > Emoji > Add custom emoji, then pick a file from this folder.'] },
  imessage: { title: 'iMessage', steps: ['Add the files to a sticker pack in Xcode, or drag a picture into Messages to use it as a sticker on iPhone: touch and hold, then Add Sticker.'] },
  line: { title: 'LINE', steps: ['Upload through LINE Creators Market (creator.line.me), which also asks for a main picture and a tab icon.'] },
};

export const GENERIC = 'Open the folder for the app you want and pick the pictures from it. Most apps take them through their “add sticker” or “upload” screen.';

export const howTo = (id: string) => HOW_TO[id];
