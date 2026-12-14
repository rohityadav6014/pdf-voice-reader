/*
 * Speech → text with the browser's built-in speech recognition (Chrome, Edge, Android, recent iPhones).
 * Hindi / Hinglish uses hi-IN, English uses en-IN or en-US. The recogniser stops by itself after a pause,
 * so it is restarted while recording. The transcript is editable and kept as a draft on this device.
 */
const Recorder = (() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const DRAFT_KEY = 'sunotes.transcript';
  let rec = null;
  let recording = false;
  let finalText = '';
  let interim = '';
  let startedAt = 0;
  let timer = null;
  let lang = 'hi-IN';
  const handlers = {};
  const on = (evt, fn) => { (handlers[evt] = handlers[evt] || []).push(fn); };
  const emit = (evt, data) => (handlers[evt] || []).forEach(fn => fn(data));

  const supported = Boolean(SR);

  function saveDraft() { try { localStorage.setItem(DRAFT_KEY, finalText); } catch { /* storage unavailable */ } }
  function loadDraft() { try { return localStorage.getItem(DRAFT_KEY) || ''; } catch { return ''; } }

  function create() {
    const r = new SR();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onresult = e => {
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) {
          finalText += (finalText && !/\s$/.test(finalText) ? ' ' : '') + t.trim();
          saveDraft();
        } else {
          interim += t;
        }
      }
      emit('text', { finalText, interim });
    };
    r.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return; // silence: keep going
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        stop();
        emit('error', 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then try again.');
        return;
      }
      if (e.error === 'network') {
        emit('error', 'Speech recognition needs an internet connection. Check your connection.');
        return;
      }
      if (e.error === 'language-not-supported') {
        stop();
        emit('error', 'This browser cannot recognise that language. Try Chrome, or pick English.');
      }
    };
    // Browsers end recognition after a pause or a time limit: restart while still recording.
    r.onend = () => {
      if (!recording) return;
      try { r.start(); } catch { setTimeout(() => { if (recording) { rec = create(); try { rec.start(); } catch { /* ignore */ } } }, 300); }
    };
    return r;
  }

  function start(language) {
    if (!supported || recording) return false;
    lang = language || lang;
    recording = true;
    startedAt = Date.now();
    rec = create();
    try { rec.start(); } catch { recording = false; return false; }
    clearInterval(timer);
    timer = setInterval(() => emit('tick', Math.floor((Date.now() - startedAt) / 1000)), 1000);
    emit('state', { recording: true });
    return true;
  }

  function stop() {
    if (!recording) return 0;
    recording = false;
    clearInterval(timer);
    try { rec && rec.stop(); } catch { /* ignore */ }
    if (interim.trim()) {
      finalText += (finalText ? ' ' : '') + interim.trim();
      interim = '';
      saveDraft();
    }
    emit('text', { finalText, interim: '' });
    emit('state', { recording: false });
    return Math.floor((Date.now() - startedAt) / 1000);
  }

  /** The user edited the transcript box by hand. */
  function setText(t) { finalText = t; saveDraft(); }
  function clear() { finalText = ''; interim = ''; saveDraft(); emit('text', { finalText, interim }); }

  finalText = loadDraft();

  return {
    on, start, stop, setText, clear, supported,
    get recording() { return recording; },
    get text() { return finalText; },
  };
})();
