<p align="center">
  <img src="icons/icon.svg" alt="Undertone logo" width="120" height="120">
</p>

<h1 align="center">Undertone</h1>

<p align="center"><a href="https://sraote.github.io/undertone/">sraote.github.io/undertone</a></p>

Free color correction for underwater photos that runs in the browser. Water absorbs red light, so photos taken underwater come out blue or green. Undertone brings the colors back, either one photo at a time or a whole dive's worth at once.

- **Scroll through water types:** the landing page has six animated scenes (Snorkel & shallow, Tropical, Blue ocean, Lake & green, Murky, Deep blue), each with its own water color and animal. Adding photos from a scene uses that scene's filter, or you can let Auto decide.
- **The background follows your filter:** in the editor, the animated water matches the filter you pick
- **Batch processing:** fix hundreds of photos, then save them all to the phone's camera roll through the share sheet, or download them as a ZIP
- **Before/after compare:** drag across the photo
- **Per-photo filters:** every upload starts with the same filter. Tap any photo to give it its own filter or fine-tune settings (strength, warmth, brightness, contrast, color boost) without touching the others. "Apply to all photos" copies one photo's settings to the whole batch.
- **Private:** photos are processed on the device and never uploaded. The site also works offline once it has loaded.
- **Phone-first:** large touch targets, and processing runs in a Web Worker so the page stays smooth

## How the correction works

Each photo is analyzed on a small sample, and the result is reduced to a single 3×4 color matrix, so applying it to a full-resolution photo takes one fast pass:

1. **Rebuild red:** mix some of the green and blue channels back into red. How much depends on the water type and on how much red the photo is missing.
2. **Auto levels:** stretch each channel separately between low and high percentiles. The gain is capped so dark water doesn't turn into noise.
3. **Partial gray-world balance:** nudge the channel averages toward each other to remove any leftover color cast.
4. **Preset look:** apply a small amount of contrast, saturation and warmth.
5. **Strength blend:** blend with the original according to the Strength setting, then apply the user's fine-tune settings.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

No build step and no dependencies: it's plain HTML, CSS and JavaScript.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page markup |
| `css/styles.css` | Styles (mobile-first) |
| `js/correct.js` | Color-correction engine and presets |
| `js/app.js` | User interface, batch queue and saving |
| `js/worker.js` | Full-resolution export off the main thread |
| `js/zip.js` | Minimal ZIP writer |
| `js/ocean.js` | Animated water background |
| `sw.js` | Offline support |

## Notes

- Export as JPEG, PNG or WebP (WebP only where the browser can write it; Safari can't), at original size, preset sizes, or a custom longest side. The panel shows the exact output size for each photo.
- EXIF data (date, GPS, camera) is not copied over.
- On phones, very large photos are capped at about 16 megapixels (40 MP on computers) because of browser canvas limits, and the app says so when that happens.
- HEIC photos open in Safari. Most other browsers can't read HEIC files.
