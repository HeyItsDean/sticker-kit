# Sticker Kit

Your own sticker and GIF library, to use wherever you chat or make things. One
codebase gives you a web app, a Windows desktop app, a Chrome and Firefox
extension, and an Android app.

**Early development.** Expect rough edges, and back up your library.

## What works now

- Add PNG, APNG, JPEG, GIF and WebP files by picking, dropping or pasting them.
  ZIP files and folders work too.
- Collections, tags, favourites, recent, and search by name or tag.
- Select several stickers at once. Merge collections. Undo deletes and merges.
- Send a sticker: copy it, share it or save it, depending on the platform.
- Back up the whole library to one ZIP file, and restore it anywhere.

## Not built yet

Background removal, sticker outlines, effects, text, GIF making, syncing between
devices, and sharing *into* the Android app from other apps.

**Each install keeps its own library.** To move stickers between them, use
**Back up library** on one and **Restore a backup** on the other.

## Get it

Every push to `main` builds all the platforms. Open the
[Builds](https://github.com/HeyItsDean/sticker-kit/actions/workflows/release.yml)
page, pick the newest green run, and download from **Artifacts** at the bottom.
You need to be signed in to GitHub. Downloads expire after a while.

To publish them as a public release page instead, use **Run workflow** on the
same page and tick **publish**.

### Web app

To host it on GitHub Pages: in the repository, go to **Settings → Pages** and set
**Source** to **GitHub Actions**, then run the Builds workflow once. It appears
at <https://heyitsdean.github.io/sticker-kit/>. Your stickers stay in your own
browser; the site only serves the app.

To run it on your own computer, see [Develop](#develop).

### Windows

Run `sticker-kit-windows-setup.exe`. The installer is not code signed, so
Windows may warn you: choose **More info**, then **Run anyway**.

- **Ctrl + Alt + K** shows or hides the window from anywhere.
- **Copy file** keeps GIFs moving when you paste them. **Copy image** copies a
  still picture.
- You can drag a sticker out of the window into another app.

macOS and Linux have no ready-made download; build them with
`pnpm build:desktop`.

### Chrome and other Chromium browsers

1. Unzip `sticker-kit-chrome.zip` into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and pick the folder.

The toolbar button opens the library in the side panel. Right-click any image and
choose **Save to Sticker Kit**.

The extension asks to read data on all websites. It needs this so that
right-click saving can download the image from whichever site you are on.

### Firefox

Open `about:debugging`, choose **This Firefox**, then **Load Temporary Add-on**,
and pick `sticker-kit-firefox.zip`. Release versions of Firefox only load
unsigned add-ons like this until the browser restarts, so back up your library
before closing it.

### Android

Copy the APK to your phone, open it, and allow installing from that source when
asked. Sending a sticker opens Android's share sheet.

> **Test builds cannot update each other.** A file named
> `sticker-kit-android-test.apk` is signed with a throwaway key. To install a
> newer one you must uninstall the old one, which **deletes your library**. Back
> up first, or set up your own signing key as below.

#### Signing key for updatable builds

Do this once, on your own computer. Keep the key file and password somewhere
safe, and never commit them or send them to anyone.

```sh
keytool -genkeypair -v -keystore stickerkit.keystore -alias stickerkit \
  -keyalg RSA -keysize 4096 -validity 10000
```

Turn the file into text:

```sh
base64 -w0 stickerkit.keystore                  # Linux
base64 -i stickerkit.keystore                   # macOS
```

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("stickerkit.keystore"))   # Windows
```

In the repository, go to **Settings → Secrets and variables → Actions** and add
two secrets: `ANDROID_KEYSTORE_BASE64` (that text) and
`ANDROID_KEYSTORE_PASSWORD`. Later builds produce `sticker-kit-android.apk`,
which installs over earlier signed builds. Moving from a test build to a signed
one still needs one uninstall.

## Privacy

There are no accounts, analytics or ads, and your library is stored on your
device. The app only goes online to fetch an image you asked the extension to
save.

## Develop

Needs Node 24 and pnpm. The desktop app also needs Rust and the
[Tauri system packages](https://tauri.app/start/prerequisites/). The Android app
needs the Android SDK and Java 21.

```sh
pnpm install
pnpm dev                 # web app
pnpm test                # unit tests
pnpm typecheck
pnpm build:web
pnpm build:extension     # apps/extension/.output
pnpm build:desktop
pnpm build:android       # then build apps/android/android with Gradle
```

Browser and desktop checks live in [`e2e/`](e2e); each script says how to run it.

### How it fits together

| Folder | What it holds |
| --- | --- |
| `packages/core` | The library itself: storage, collections, search, backup. No screens. |
| `packages/app` | Every screen, shared by all platforms. |
| `apps/web`, `apps/extension`, `apps/desktop`, `apps/android` | Small shells that tell the screens how to copy, share and save on that platform. |

A feature built in `core` or `app` reaches every platform at once.

## Licence

[MIT](LICENSE). Bundled typeface: Bricolage Grotesque, under the SIL Open Font
License.
