# Serifu (セリフ) — Selectable Netflix Japanese Subtitles

A tiny browser extension that does one thing: shows Netflix's **Japanese subtitles as real, selectable text** (styled like Netflix's own) so **Yomitan** can scan them.

It also automatically switches the player to **Japanese audio + Japanese subtitles**.

## How it works

Netflix normally sends Japanese subtitles as *images* in the browser. Serifu asks Netflix for the text (WebVTT) version too, downloads the Japanese track, and draws it over the video as plain HTML text. Netflix's own image subtitles are hidden while Serifu's are showing.

Japanese **CC** (closed captions) is preferred; regular Japanese subtitles are the fallback.

## Install in Firefox (142+)

1. Go to `about:debugging#/runtime/this-firefox`.
2. **Load Temporary Add-on…** → select `manifest.json` in this folder.
3. Go to `about:addons` → Serifu → **Permissions** and make sure netflix.com access is allowed.
4. Disable Subadub / asbplayer on Netflix (they hook the same things).
5. Open any title on netflix.com and press play.

Temporary add-ons are removed when Firefox restarts. To install permanently, sign it for free as an
*unlisted* add-on (only you get the file; it is not published):

1. Create API credentials at https://addons.mozilla.org/developers/addon/api/key/
2. From this folder run:
   ```
   npx web-ext sign --channel=unlisted --ignore-files kura.code-workspace --api-key=YOUR_JWT_ISSUER --api-secret=YOUR_JWT_SECRET
   ```
3. Drag the generated `.xpi` from `web-ext-artifacts/` into Firefox.

Bump `"version"` in `manifest.json` before signing again — each signed version must be unique.

## Install in Chrome / Edge / Brave

1. Go to `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → select this folder.

## Tweaking the look

Edit the variables at the top of `src/netflix.css`:

- `--serifu-font-scale` — text size relative to video height
- `--serifu-bottom` — distance from the bottom of the video

Then hit the reload icon on the extension card and refresh Netflix.

## Troubleshooting

Open DevTools (F12) → Console and filter for `[Serifu]`. You should see e.g.
`Loaded 412 cues from 日本語 [CC]`.

## License

[MIT](LICENSE)

