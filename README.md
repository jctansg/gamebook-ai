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

## Languages
English, 中文, हिन्दी, Español, Français, Bahasa Indonesia, Português, Русский, العربية, 日本語, 한국어, Tiếng Việt — pick a language in the topbar.

## AI configuration (BYOK)
- OpenAI-compatible chat-completions endpoint; enter base URL, API key and model in AI settings
- Key stays in this browser's localStorage (`gamebook-ai.v1`); requests go only to your endpoint
- The full story lives locally — each new page is generated from your recent choices, keeping established details consistent

## Run locally
Any static server from the repo root or this folder:
```bash
python3 -m http.server 8000
# → http://localhost:8000/gamebook-ai/index.html
```

## Structure
```
gamebook-ai/
├── index.html … vn.html   # one page per language
├── style.css              # all styles
├── app.js                 # application logic (ES module)
├── i18n.js                # dictionaries + t()/applyStaticI18n()
├── sw.js                  # service worker (PWA offline cache)
├── manifest.webmanifest   # PWA manifest
└── icon.svg / og-image.png
```

## License
MIT
