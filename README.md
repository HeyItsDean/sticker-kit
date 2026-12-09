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
- Edit a sticker: crop (free, square, 4:3, 3:4, 16:9), turn and flip, add text,
  add a die-cut outline, and shrink it to 512 or 256 px. Open a sticker and press
  **Edit sticker**. The result is saved as a new PNG, or in place of the original
  (you can undo). Edited animated stickers become still pictures.
- Cut out the subject: in **Edit → Cutout**, choose a method. **Subject** finds the
  subject with a small AI model that runs on your device; nothing is uploaded and
  it works offline. **Edges** clears a plain backdrop, **Colour** removes whatever
  you tap, and **Brush** erases or brings back by hand. Methods can be combined,
  and **Trim edge** and **Soften** tidy the outline. The first cut loads about
  20 MB of model and runtime, which are then kept.
- On phones the library sits in a tab bar at the bottom: Stickers, Favourites,
  Recent, Collections and More.
- On Android, share images, GIFs and ZIP files from any app straight into Sticker Kit.
- Check for new versions from **More → About and updates**. Android installs the
  update itself; the other apps open the download page.

## Not built yet

Tap-to-pick subjects, effects, editing GIFs frame by frame, GIF making, syncing between
devices, and updating the Windows app without a visit to the download page.

**Each install keeps its own library.** To move stickers between them, use
**Back up library** on one and **Restore a backup** on the other.

The subject finder uses [U²-Net-P](https://github.com/xuebinqin/U-2-Net) (Apache-2.0)
through [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT). Both
ship with the app. The model file is in `packages/app/src/cutout/models/`.

## Get it

Every push to `main` builds all the platforms. Open the
[Builds](https://github.com/HeyItsDean/sticker-kit/actions/workflows/release.yml)
page, pick the newest green run, and download from **Artifacts** at the bottom.
You need to be signed in to GitHub. Downloads expire after a while.

To publish a version, see [Making a release](#making-a-release). Running the
workflow by hand with **publish** ticked makes a **Latest build** pre-release for
testing; the in-app update check ignores it.

### Sharing into the Android app

In any app, choose **Share** on a picture, GIF or ZIP file, then **Sticker Kit**.
Several files at once work too. They are added to **All stickers**; move them
into a collection afterwards. Files over 25 MB (ZIP files over 512 MB) are
skipped, and the app says which.

### Updating

Open **More → About and updates**. The app looks for a new version once a day
when that is switched on, and you can turn it off there.

| Where | What happens |
| --- | --- |
| Android | **Update now** downloads the signed APK, checks it matches what GitHub published and that it carries your signing key, then hands it to Android to install. Your library stays. The first time, Android asks you to allow installs from Sticker Kit. |
| Windows, Chrome, Firefox | The app finds the new version and opens its download page. Install it over the old one. |
| Web app | Updates itself when you reload. |

Android only updates from builds signed with your own key (see below). If the
key differs, Android refuses the install and the app tells you how to switch
safely.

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

## Making a release

The in-app update check reads GitHub's latest **release**, so a new version
needs one.

```sh
pnpm set-version 0.2.0        # writes the version everywhere it lives
git commit -am "Release 0.2.0"
git tag v0.2.0
git push origin main v0.2.0
```

Pushing the tag builds every platform and publishes the release with the
downloads attached. The build stops if the tag and the app's version differ. A
version with a dash, such as `0.3.0-beta.1`, is a pre-release and nobody is
offered it. Without the signing secrets above, the release has no
`sticker-kit-android.apk` and Android installs can't update from it.

Windows and the extension can't install themselves yet. That needs a signing key
for the Tauri updater, which isn't set up.

## Privacy

There are no accounts, analytics or ads, and your library is stored on your
device. The app goes online to fetch an image you asked the extension to save,
and, in the Android, Windows and extension apps, to ask `api.github.com` for the
newest release once a day (GitHub sees your IP address, nothing else). Turn that
off in **About and updates**. Updating on Android also downloads the APK from
`github.com`. The web app never checks.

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
