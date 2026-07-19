# Running on iPhone Safari

## Why a downloaded HTML file is static

On iPhone, HTML files opened from Downloads, Files, Mail, or an attachment link are commonly displayed by the iOS Quick Look document viewer. The viewer can appear inside Safari, but it does not execute the embedded plotting application. The static preview is therefore expected in that mode.

## Interactive use on the same Wi-Fi

From the project directory on a computer:

```bash
python3 -m http.server 8000 --bind 0.0.0.0
```

Find the computer's LAN address and open this URL in Safari on the iPhone:

```text
http://COMPUTER-LAN-IP:8000/docs/
```

Both devices must be on the same network, and the computer firewall must allow incoming connections to port 8000.

## Public HTTPS deployment

The `docs/` directory is a complete static site. Upload the entire directory—not only `index.html`—so `app.js`, `styles.css`, `preview.png`, `plot3d/`, and `vendor/` keep their relative paths. It can be published directly with GitHub Pages, Netlify, Cloudflare Pages, or another static host. No build step, server code, CDN, or API keys are required.

Once hosted, open the HTTPS URL in Safari. The 3D surface and all three uPlot panels are interactive.
