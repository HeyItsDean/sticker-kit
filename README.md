# Sticker Kit

Your own sticker and GIF library, to use wherever you chat or make things. One
codebase gives you a web app, a Windows desktop app, a Chrome and Firefox
extension, and an Android app.

**Early development.** Expect rough edges, and back up your library.

## What works now

- Add PNG, APNG, JPEG, GIF and WebP files by picking, dropping or pasting them.
  ZIP files and folders work too.
- Collections, tags, favourites, and search by name or tag. **GIFs** (any moving
  picture) have a tab of their own, apart from still **Stickers**.
- Select several stickers at once. Merge collections. Undo deletes and merges.
- Send a sticker: copy it, share it or save it, depending on the platform.
- Back up the whole library to one ZIP file, and restore it anywhere.
- Edit a sticker: crop (free, square, 4:3, 3:4, 16:9), turn and flip, add text,
  add a die-cut outline, and shrink it to 512 or 256 px. Open a sticker and press
  **Edit sticker**. Edits never destroy anything: Sticker Kit keeps the untouched
  original, so you can reopen a sticker later and change its crop, words, cutout or
  outline, or press **Put the original back**. **Save as copy** makes a second
  sticker instead. Backups include the originals.
- Cut out the subject: in **Edit → Cutout**, choose a method. **Subject** finds the
  subject with an AI model that runs on your device (nothing is uploaded); pick
  **Fast**, **Balanced**, **Detailed** or **Drawing**, since some suit a picture
  better than others. **Edges** clears a plain backdrop, **Colour** removes whatever
  you tap, and **Brush** erases or brings back by hand. Methods can be combined,
  and **Trim edge** and **Soften** tidy the outline. Fast ships with the app (about
  20 MB with the runtime); the others download once, when first used, and are kept.
  After adding a picture, the **Cut out** button on the message opens the tool.
- Shapes: the **Shape** tool in the picture and GIF editors cuts a sticker into one of about 40
  shapes. **Basic** has circles, rounded squares, stars, hearts, a moon, a cloud, a speech bubble and more;
  **Stamps** has postage stamp perforations, scallops, zigzag, wave, torn paper, tickets and coupons;
  **Frames** has gallery, wood, modern and antique frames, a porthole, a photo print and a film strip.
  Each shape has its own setting (points, teeth, rounding), and you can change its size, turn it, move
  it, stretch it to fill the picture, add a border, a mat and a thin line, or cut it out as a hole instead.
  An outline drawn after a shape follows the shape. Works on every frame of a GIF or animated WebP.
- Outlines come in five styles: **Sticker** (a solid die-cut border), **Line**
  (a thin ring), **Double** (a border with an inner line), **Shadow** and **Glow**,
  with thickness and colour, and an edge that is **Smooth** or **Follows the shape**.
  Edges are drawn at full resolution, so they stay crisp.
- One outline for a whole collection: open the collection, then **⋯ → Outline for
  all stickers**. You see it on some of your stickers first, and it is undoable.
  Each sticker keeps its own crop, words and cutout.
- Collections are shown as folders with their stickers inside. A list or gallery
  button switches the layout, for collections and for stickers.
- Put the stickers of a collection in the order you want: open it, press
  **Reorder**, then drag them (or use the arrow keys). That is the order a
  WhatsApp pack gets.
- Hold a sticker or GIF to copy it, so you can paste it straight into a chat.
  (Browsers can only copy still pictures; the Android app copies GIFs too.)
- Moving stickers are tagged **Moving** (and found by searching “moving”). To use one
  where only still pictures work, such as a WhatsApp pack, open it and press
  **Make it a still sticker**, or select several, or use **⋯ → Make … still** on a
  collection. The first frame becomes the sticker, with its transparency, and the moving
  original is kept, so **Bring the animation back** and Undo both work. In a WhatsApp
  pack's sheet, **Make … still and add them to the pack** does it in one tap.
- GIF settings: open a GIF to change its speed (0.5× to 2×) and how often it
  repeats, or to make a still sticker from its first frame. The original GIF is
  kept, so settings never pile up.
- On Android, send a collection to **WhatsApp** as a sticker pack: open the
  collection and press **WhatsApp**. WhatsApp asks you to confirm. Add stickers,
  edit them or change their order later and the collection shows
  **Update in WhatsApp**. Packs hold 3 to 30 still
  stickers (a bigger collection is split into several packs), and each sticker
  becomes a 512 × 512 WebP under 100 KB. Animated stickers are left out.
- On phones the library sits in a tab bar at the bottom: Stickers, GIFs, Favourites,
  Collections and More.
- On Android, share images, GIFs and ZIP files from any app straight into Sticker Kit.
- Check for new versions from **More → About and updates**. Android installs the
  update itself; the other apps open the download page.

## Squeezing and converting

Animated WebPs and GIFs share one editor (trim, speed, crop, size, still, and a **Compress** tab with a live
before-and-after size). Convert GIF and animated WebP to each other in one tap, or in bulk with **Convert format**
(also APNG). **Make smaller** fits a selection under a platform's limit. **Export for…** (in the viewer, and on a
selection) makes a file for each platform you pick (WhatsApp, Telegram, Signal, Discord, iMessage, LINE, Slack, X, GIPHY),
checks it against that platform's published rules and saves it, or all of them in one zip with a folder per platform.
Telegram video stickers (WebM) and Lottie are not supported yet. What each platform wants and how the squeezing works is in [docs/STICKER-GUIDE.md](docs/STICKER-GUIDE.md).

## Not built yet

Tap-to-pick subjects, effects, editing GIFs frame by frame, GIF making, syncing between
devices, and updating the Windows app without a visit to the download page.

**Each install keeps its own library.** To move stickers between them, use
**Back up library** on one and **Import a backup or collections** on the other.

The subject finder runs [U²-Net](https://github.com/xuebinqin/U-2-Net),
[Silueta](https://github.com/danielgatis/rembg) and
[IS-Net](https://github.com/xuebinqin/DIS) models (Apache-2.0 or MIT; see
`packages/app/src/cutout/models/NOTICE.md`) through
[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT). The Fast model
ships with the app. The larger ones live in `apps/web/public/models/`, are served from
the web app's address, and are downloaded on first use, so on a fresh install they
need the web app to be deployed and you to be online once.

## Install the web app (PWA)

The web app installs like an app and works offline. On Android Chrome and desktop Chrome or
Edge use **More → Install the app**. On iPhone and iPad open it in Safari, press Share, then
**Add to Home Screen**. The app asks the browser to keep its library
(`navigator.storage.persist`). Safari clears a website's data after about 7 days without a visit
unless it is added to the Home Screen, so install it there and keep a backup.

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
Several files at once work too. They are added to **Stickers** (or **GIFs**
for moving pictures); move them into a collection afterwards. Files over 25 MB (ZIP files over 512 MB) are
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

### Chrome and other Chromium browsers (Edge, Brave)

To try it now:

1. Unzip `sticker-kit-chrome.zip` into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and pick the folder.

The toolbar button opens the library as a panel on the page you are on. Drag its title
bar to float it (drop it at a screen edge to dock), drag its edges to resize, or minimize
it to a small bubble; right-click the toolbar button to dock it left or right, float it,
or use the browser's own side panel instead. `Alt+Shift+S` shows and hides it. Right-click any image and
choose **Save to Sticker Kit**. It is the same app as the web and Android versions:
the same tabs, edits, collections, GIF settings and "make still", and holding a
sticker copies it. A moving GIF can't be copied through a browser, so use
**Save file** for those.

A copy loaded from a folder never updates itself, because Chrome only updates
extensions that come from its Web Store. So that copy checks GitHub once a day and
tells you in **About and updates** when a new version is out. To update it, unzip the
new zip over the same folder, then press the reload arrow on `chrome://extensions`.
Your library is kept.

The extension asks to read data on all websites. It needs this so that
right-click saving can download the image from whichever site you are on.

#### Auto-updating Chrome

Put the extension in the Chrome Web Store as an **unlisted** item (only people with the
link can find it) and Chrome will then update it by itself, a few hours after each
release. Releases are sent to the store by the Builds workflow, once you have done this
one-time setup:

1. Register a [Chrome Web Store developer account](https://chrome.google.com/webstore/devconsole)
   (a one-off US$5 fee).
2. Choose **Add new item**, upload `sticker-kit-chrome.zip` from a release, fill in the
   listing, and set **Visibility** to **Unlisted**. Submit it for review. Note the item's ID.
3. Create Google API credentials for the store, following the
   [chrome-webstore-upload guide](https://github.com/fregante/chrome-webstore-upload-keys):
   a client ID, a client secret and a refresh token.
4. In the repository, under **Settings → Secrets and variables → Actions**, add
   `CHROME_EXTENSION_ID`, `CHROME_CLIENT_ID`, `CHROME_CLIENT_SECRET` and `CHROME_REFRESH_TOKEN`.

From then on each version tag (`v0.4.1` and so on) is sent to the store after the release is
made. Pre-release tags are not. Until the secrets exist the step is skipped. An extension
installed from the store does not run its own GitHub check, because the browser handles it.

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
pnpm set-version 0.4.0        # writes the version everywhere it lives
git commit -am "Release 0.4.0"
git tag v0.4.0
git push origin main v0.4.0
```

Pushing the tag builds every platform and publishes the release with the
downloads attached. (If you made the release page by hand first, the build adds the
files to it.) The build stops if the tag and the app's version differ. A
version with a dash, such as `0.3.0-beta.1`, is a pre-release and nobody is
offered it. Without the signing secrets above, the release has no
`sticker-kit-android.apk` and Android installs can't update from it.

Windows can't install updates itself yet. That needs a signing key for the Tauri
updater, which isn't set up. The Chrome extension updates itself only once it is in
the Chrome Web Store (see above); the Firefox one has to be loaded again.

## Privacy

There are no accounts, analytics or ads, and your library is stored on your
device. The app goes online to fetch an image you asked the extension to save,
and, in the Android, Windows and extension apps (an extension installed from the Chrome Web Store skips this), to ask `api.github.com` for the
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
