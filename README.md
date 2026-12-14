# Sunotes

**Sunotes** ("suno" = listen, + notes): upload a PDF or Word (.docx) file → listen to it in English or Hindi with a female voice, and download page-by-page notes.

**Live site:** https://sunotes-sigma.vercel.app (Vercel) · https://rohityadav6014.github.io/pdf-voice-reader/ (GitHub Pages)

## Run

Double-click `index.html`, or serve the folder (recommended):

```
python -m http.server 8765
```

then open http://localhost:8765. Try it with `sample.pdf` or `sample.docx`.

**Best voices:** Microsoft Edge (natural voices *Neerja* for English, *Swara* for Hindi) or Google Chrome (*Google हिन्दी*).
If no Hindi voice shows up, add Hindi in Windows Settings → Time & language → Speech.

## Features

- **PDF and Word**: PDFs are shown page by page; Word (.docx) files are shown as page-sized sections in a large,
  easy-to-read layout. Old .doc files need to be saved as .docx first.
- **Double-click any word** to start reading from that word (double-tap on phones).
- **Hide panel** gives the document the full width; zoom with − / +.
- **Skip**: previous/next sentence, previous/next page, or drag the slider. Keys: `Space`, `←/→`, `Shift+←/→`.
- **English / हिन्दी audio**: Hindi is translated sentence by sentence (Google Translate) and read by a Hindi voice.
- **Background music** at 40% under the reading voice (adjustable). It starts and pauses with the reading and loops.
  By default it plays the tracks in the `music/` folder: name them `music1.mp3`, `music2.mp3`, … (or list any
  file names in `music/playlist.json` as `["song.mp3", …]`). You can paste a YouTube link or upload an audio file
  instead; "Use default music" goes back to the folder. If the folder is empty, a YouTube study-music video is embedded.
- **Notes per page**: title, definitions and key points, in English or Hindi.
  Download as Word (.doc), text (.txt) or PDF (print → Save as PDF), or per page.

## Smart notes (AI) and recording

- **Record a lecture** (home page): speak in Hindi, Hinglish or English; the browser's speech recognition writes it down
  (Chrome, Edge, Android, recent iPhones). The transcript is editable and kept as a draft on the device.
- **Smart notes** (from a recording, or the Notes tab of any PDF/Word file): Google Gemini turns the text into complete notes
  in English or हिन्दी — underlined topics, **bold** key words, key terms, related topics, quick revision — plus a
  click-to-expand **topic map** (main topic → sub-types with easy meanings and key words), a **mind map**, **flowcharts**
  for processes, and the cleaned-up transcript. Download as Word or PDF.
- Runs on Vercel (`/api/notes`). Needs a `GEMINI_API_KEY` environment variable (Google AI Studio, free tier).
  Limits: 5 per visitor per day and 150 per day in total (`AI_DAILY_PER_VISITOR`, `AI_DAILY_TOTAL`); the admin is not limited.
  Identical requests are cached for 7 days. On Gemini's free tier, Google may use submitted text to improve its products.

## Analytics & admin panel

- Every action (opening files, play/pause, skips, double-click starts, language, voice, speed, zoom, notes, downloads,
  resume, music, errors) is sent anonymously to Google Analytics (`G-0FCQPQX51P`) and to the site's own collector
  (`/api/track` on Vercel). No file names, document text, notes or IP addresses are stored.
- **Reviews:** visitors rate Sunotes (1–5 stars) and comment at the bottom of the home page (`/api/reviews`); one per visitor per day, no links, bot trap; the admin can delete reviews.
- **Admin panel:** https://sunotes-sigma.vercel.app/admin — visitors, active now, page views, files opened, listening,
  downloads, a daily chart and breakdowns (country, device, browser, referrer, file type, language, speed, skips, problems).
- It needs two settings in the Vercel project: an **Upstash for Redis** database (Storage tab, free plan) connected to
  the project, plus `ADMIN_EMAIL` (the admin ID) and `ADMIN_PASSWORD` environment variables that only the owner knows.

## Notes

- Your file is processed in the browser. Only the text sent for Hindi translation leaves your device.
- Scanned PDFs (images with no selectable text) can't be read aloud.
- Audio plays live in the browser; the browser speech engine can't save it as an MP3 file.
