# Gamebook AI (Wayfarer)

An AI-written choose-your-own-adventure — pick a genre, tone and protagonist, then read your story one interactive page at a time.

**Live:** https://jctansg.github.io/gamebook-ai/

## Features
- 8 genres (fantasy, sci-fi, cyberpunk, mystery, horror, noir, historical, weird west) and 6 tones
- Customize protagonist, setting and must-include elements; all/teen/mature content rating
- The AI narrates one page at a time; you pick from 3 choices to continue the story
- Story state and history persist in this browser — resume where you left off
- Streaming page generation with retry on failure
- Dark/light theme, share button, installable PWA with offline cache
- 12 languages: English, 中文, हिन्दी, Español, Français, Bahasa Indonesia, Português, Русский, العربية, 日本語, 한국어, Tiếng Việt

## Stack
- Astro 7 with `output: 'static'`
- Vanilla JavaScript for client behaviour
- No React, no Tailwind, no backend services

## Requirements
- Node.js `>=22.23.4`
- npm

## Commands
Run these from the project root:

```sh
npm install
npm run dev       # local dev server at localhost:4321/gamebook-ai/
npm run build     # production build into dist/
npm run preview   # preview dist/ locally
npm run astro ... # run Astro CLI commands
```

The deployable site is the `dist/` directory. It is deployed at `https://jctansg.github.io/gamebook-ai/`, so `astro.config.mjs` sets `site` and `base`.

## Languages
English lives at `/`; the other 11 languages get their own routes (`/zh/`, `/hi/`, `/es/`, `/fr/`, `/id/`, `/pt/`, `/ru/`, `/ar/`, `/ja/`, `/ko/`, `/vi/`). `vn` is the internal code; it maps to the ISO `vi` prefix. Pick a language in the topbar to switch.

## AI configuration (BYOK)
- OpenAI-compatible chat-completions endpoint; enter base URL, API key and model in AI settings
- Key stays in this browser's localStorage (`gamebook-ai`); requests go only to your endpoint
- The full story lives locally — each new page is generated from your recent choices, keeping established details consistent

## Project structure
```text
src/
├── components/       Topbar, setup, reader, footer, settings and contact pieces
├── pageComponents/   Gamebook page body
├── layouts/          Base HTML document and head metadata
├── lib/              i18n dictionaries, locale helpers, SEO, sitemap
├── pages/            Routes (/ and /[locale]/), 404 and sitemap.xml endpoint
├── scripts/          Vanilla client entrypoint (app.js)
└── styles/           Global CSS
public/
├── icon.svg
├── og-image.png
├── manifest.webmanifest
└── sw.js             Service worker (PWA offline cache)
```

## Updating content
- Site identity and canonical URL: `SITE` in `src/content.js`
- Languages and URL prefixes: `src/lib/locales.js`
- Translations: `STR` in `src/lib/i18n.js`
- Page copy and markup: `src/components/*.astro`
- AI prompt and app logic: `src/scripts/app.js`

## Deployment
1. Run `npm run build`.
2. Upload the contents of `dist/` to the static host.
3. Confirm `SITE.url` in `src/content.js` and `base` in `astro.config.mjs` match the final public URL.

## License
MIT
