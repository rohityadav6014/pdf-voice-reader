/*
 * Smart notes: sends a transcript or document text to /api/notes (Google Gemini) and shows the result as
 * structured notes (underlined topics, bold key words), a click-to-expand topic map, a mind map,
 * flowcharts, and the cleaned-up transcript. Downloads as Word or PDF.
 */
const SmartNotes = (() => {
  const $ = id => document.getElementById(id);
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  // The API runs on Vercel; the GitHub Pages copy of the site calls it there.
  const API = isLocal || /vercel\.app$/.test(location.hostname) ? '/api/notes' : 'https://sunotes-sigma.vercel.app/api/notes';

  let deps = { show: () => {}, toast: () => {} };
  let request = null;      // { text, source, title, target, back }
  let notes = null;
  let path = [];           // selected nodes in the topic map, root first
  let busy = false;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /** Escape, then turn **key words** into bold. */
  const md = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*\*/g, '');
  const plain = s => String(s == null ? '' : s).replace(/\*\*/g, '');

  const L = {
    en: { overview: 'Overview', keyTerms: 'Key terms', related: 'Related topics', revision: 'Quick revision', relatedTag: 'Related topic',
      subtypes: n => (n ? `${n} sub-type${n > 1 ? 's' : ''} below. Tap one to open it.` : 'No further sub-types.'), keywords: 'Key words', term: 'Term', meaning: 'Meaning',
      noFlow: 'This material has no step-by-step process, so there is no flowchart.', tapHint: 'Tap the main topic, then its sub-types, to explore.' },
    hi: { overview: 'सारांश', keyTerms: 'मुख्य शब्द और अर्थ', related: 'संबंधित विषय', revision: 'जल्दी दोहराएँ', relatedTag: 'संबंधित विषय',
      subtypes: n => (n ? `नीचे ${n} उप-प्रकार हैं। खोलने के लिए किसी पर टैप करें।` : 'इसके आगे कोई उप-प्रकार नहीं।'), keywords: 'मुख्य शब्द', term: 'शब्द', meaning: 'अर्थ',
      noFlow: 'इस सामग्री में कोई क्रमवार प्रक्रिया नहीं है, इसलिए फ्लोचार्ट नहीं है।', tapHint: 'मुख्य विषय पर टैप करें, फिर उसके उप-प्रकारों पर।' },
  };
  const t = () => L[(request && request.target) || 'en'];

  function visitorId() {
    try { return localStorage.getItem('sunotes.vid') || 'anon00000000'; } catch { return 'anon00000000'; }
  }

  /* ---------- Generate ---------- */
  async function open(req) {
    request = { ...req };
    notes = null;
    deps.show('smart');
    setLang(request.target);
    $('smartTitle').textContent = request.title || (request.source === 'speech' ? 'Recording' : 'Smart notes');
    $('smartBack').textContent = request.backLabel || '← Back';
    await generate();
  }

  async function generate() {
    if (busy) return;
    busy = true;
    showState('loading');
    const started = Date.now();
    const msgs = request.target === 'hi'
      ? ['आपके नोट्स बन रहे हैं…', 'विषयों को व्यवस्थित किया जा रहा है…', 'माइंड मैप बन रहा है…', 'लगभग तैयार…']
      : ['Reading your material…', 'Organising the topics…', 'Building the mind map and flowcharts…', 'Almost ready…'];
    const tick = setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      $('smartLoadingText').textContent = msgs[Math.min(msgs.length - 1, Math.floor(s / 12))];
      $('smartLoadingTime').textContent = `${s}s`;
    }, 1000);
    $('smartLoadingText').textContent = msgs[0];
    $('smartLoadingTime').textContent = '0s';

    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vid: visitorId(), text: request.text, source: request.source, target: request.target, title: request.title || '' }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(body.message || 'Something went wrong making the notes.'), { code: body.error || res.status });
      notes = body.notes;
      Analytics.event('smart_notes', { source: request.source, language: request.target, cached: Boolean(body.cached) });
      render();
      showState('ready');
      if (body.truncated) deps.toast('This file is long, so the smart notes cover its first part (about 40,000 characters).', 7000);
    } catch (err) {
      const offline = err instanceof TypeError;
      Analytics.event('smart_notes_failed', { source: request.source, reason: offline ? 'network' : String(err.code || 'error') });
      $('smartErrorText').textContent = offline ? 'Could not reach the server. Check your internet connection and try again.' : err.message;
      showState('error');
    } finally {
      clearInterval(tick);
      busy = false;
    }
  }

  function showState(s) {
    $('smartLoading').hidden = s !== 'loading';
    $('smartError').hidden = s !== 'error';
    $('smartBody').hidden = s !== 'ready';
    $('smartDoc').disabled = $('smartPdf').disabled = s !== 'ready';
  }

  function setLang(lang) {
    $('smartLang').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.lang === lang));
  }

  /* ---------- Render ---------- */
  function render() {
    $('smartTitle').textContent = notes.title;
    renderNotes();
    path = [notes.topic_tree];
    renderTree();
    renderMind();
    renderFlows();
    $('st-flow').hidden = !notes.flowcharts.length;
    $('st-text').hidden = !notes.clean_text;
    $('sp-text').innerHTML = notes.clean_text
      ? notes.clean_text.split(/\n{2,}|\n/).filter(p => p.trim()).map(p => `<p>${md(p)}</p>`).join('') : '';
    selectTab('notes');
  }

  function renderNotes() {
    const tx = t();
    let h = '';
    if (notes.summary) h += `<section class="sn-card sn-summary"><h2 class="topic">${tx.overview}</h2><p>${md(notes.summary)}</p></section>`;
    notes.sections.forEach(s => {
      h += `<section class="sn-card${s.related ? ' is-related' : ''}">
        <h2 class="topic">${md(s.heading)}${s.related ? ` <span class="tag">${tx.relatedTag}</span>` : ''}</h2>
        <ul>${s.points.map(p => `<li>${md(p)}</li>`).join('')}</ul>
        ${s.keywords.length ? `<div class="chips">${s.keywords.map(k => `<span>${esc(k)}</span>`).join('')}</div>` : ''}
      </section>`;
    });
    if (notes.key_terms.length) {
      h += `<section class="sn-card"><h2 class="topic">${tx.keyTerms}</h2><table class="sn-terms"><thead><tr><th>${tx.term}</th><th>${tx.meaning}</th></tr></thead><tbody>
        ${notes.key_terms.map(k => `<tr><td><strong>${esc(plain(k.term))}</strong></td><td>${md(k.meaning)}</td></tr>`).join('')}</tbody></table></section>`;
    }
    if (notes.related_topics.length) {
      h += `<section class="sn-card"><h2 class="topic">${tx.related}</h2><ul>${notes.related_topics.map(r => `<li><strong>${esc(plain(r.topic))}</strong> — ${md(r.why)}</li>`).join('')}</ul></section>`;
    }
    if (notes.quick_revision.length) {
      h += `<section class="sn-card"><h2 class="topic">${tx.revision}</h2><ul class="sn-check">${notes.quick_revision.map(q => `<li>${md(q)}</li>`).join('')}</ul></section>`;
    }
    $('sp-notes').innerHTML = h;
  }

  /* Topic map: main topic → tap to reveal sub-types, each with an easy meaning and key words. */
  function renderTree() {
    const tx = t();
    const rows = [];
    rows.push([path[0]]);
    for (let k = 1; k < path.length; k++) rows.push(path[k - 1].children);
    const last = path[path.length - 1];
    if (last.children.length) rows.push(last.children);

    let h = `<p class="small muted tree-hint">${tx.tapHint}</p><div class="tree">`;
    rows.forEach((row, level) => {
      if (level > 0) h += '<div class="tree-arrow" aria-hidden="true"></div>';
      h += `<div class="tree-row level-${Math.min(level, 3)}">`;
      row.forEach((node, i) => {
        const selected = path[level] === node;
        h += `<button class="tree-node${selected ? ' selected' : ''}${node.children.length ? ' has-kids' : ''}" data-level="${level}" data-i="${i}">
          <span class="tree-label">${esc(plain(node.label))}</span>${node.children.length ? `<span class="tree-count">${node.children.length}</span>` : ''}</button>`;
      });
      h += '</div>';
    });
    h += '</div>';
    h += `<div class="tree-detail">
      <div class="tree-crumbs">${path.map(n => esc(plain(n.label))).join(' <span>›</span> ')}</div>
      <h3 class="topic">${esc(plain(last.label))}</h3>
      ${last.meaning ? `<p>${md(last.meaning)}</p>` : ''}
      ${last.keywords.length ? `<div class="chips">${last.keywords.map(k => `<span>${esc(k)}</span>`).join('')}</div>` : ''}
      <p class="small muted">${tx.subtypes(last.children.length)}</p>
    </div>`;
    $('sp-tree').innerHTML = h;
  }

  function rowNodes(level) {
    return level === 0 ? [path[0]] : (path[level - 1] || path[path.length - 1]).children;
  }

  /* Mind map: radial layout, main topic in the middle. */
  function wrapLabel(s, max) {
    const words = plain(s).split(/\s+/);
    const lines = [];
    let line = '';
    words.forEach(w => {
      if ((line + ' ' + w).trim().length > max && line) { lines.push(line); line = w; } else line = (line + ' ' + w).trim();
    });
    if (line) lines.push(line);
    if (lines.length > 2) { lines.length = 2; lines[1] = lines[1].slice(0, max - 1) + '…'; }
    return lines;
  }

  function renderMind() {
    const root = notes.topic_tree;
    const W = 1100, H = 760, cx = W / 2, cy = H / 2;
    const kids = root.children.slice(0, 8);
    const r1 = 220, r2 = 345;
    const nodes = [];
    const links = [];
    nodes.push({ x: cx, y: cy, node: root, level: 0, id: 'r' });
    const n1 = Math.max(kids.length, 1);
    kids.forEach((k, i) => {
      const a = -Math.PI / 2 + (i / n1) * Math.PI * 2;
      const p = { x: cx + Math.cos(a) * r1, y: cy + Math.sin(a) * r1 * 0.78, node: k, level: 1, id: `k${i}` };
      nodes.push(p);
      links.push([{ x: cx, y: cy }, p, 1]);
      const gk = k.children.slice(0, 5);
      const span = (Math.PI * 2 / n1) * 0.8;
      gk.forEach((g, j) => {
        const b = a + (gk.length === 1 ? 0 : (j / (gk.length - 1) - 0.5) * span);
        const q = { x: cx + Math.cos(b) * r2, y: cy + Math.sin(b) * r2 * 0.92, node: g, level: 2, id: `k${i}g${j}` };
        nodes.push(q);
        links.push([p, q, 2]);
      });
    });
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Mind map of ${esc(plain(root.label))}">`;
    links.forEach(([a, b, lvl]) => {
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      svg += `<path class="mm-link l${lvl}" d="M${a.x},${a.y} Q${mx + (cy - my) * 0.15},${my + (mx - cx) * 0.15} ${b.x},${b.y}"/>`;
    });
    nodes.forEach(p => {
      const max = p.level === 0 ? 18 : p.level === 1 ? 16 : 15;
      const lines = wrapLabel(p.node.label, max);
      const fs = p.level === 0 ? 17 : p.level === 1 ? 14 : 12.5;
      const w = Math.max(...lines.map(l => l.length)) * fs * 0.56 + 26;
      const h = lines.length * fs * 1.25 + 16;
      svg += `<g class="mm-node l${p.level}" data-id="${p.id}" tabindex="0" role="button">
        <rect x="${p.x - w / 2}" y="${p.y - h / 2}" width="${w}" height="${h}" rx="${p.level === 0 ? 14 : 10}"/>
        ${lines.map((l, i) => `<text x="${p.x}" y="${p.y - (lines.length - 1) * fs * 0.62 + i * fs * 1.25 + fs * 0.35}" font-size="${fs}" text-anchor="middle">${esc(l)}</text>`).join('')}
      </g>`;
    });
    svg += '</svg>';
    $('sp-mind').innerHTML = `<div class="mind-wrap">${svg}</div><div class="mind-detail" id="mindDetail"><p class="small muted">${t().tapHint}</p></div>`;
    $('sp-mind').querySelectorAll('.mm-node').forEach(g => {
      const p = nodes.find(n => n.id === g.dataset.id);
      const showIt = () => {
        $('sp-mind').querySelectorAll('.mm-node').forEach(x => x.classList.toggle('selected', x === g));
        $('mindDetail').innerHTML = `<h3 class="topic">${esc(plain(p.node.label))}</h3>${p.node.meaning ? `<p>${md(p.node.meaning)}</p>` : ''}
          ${p.node.keywords.length ? `<div class="chips">${p.node.keywords.map(k => `<span>${esc(k)}</span>`).join('')}</div>` : ''}`;
      };
      g.addEventListener('click', showIt);
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showIt(); } });
    });
  }

  function renderFlows() {
    if (!notes.flowcharts.length) { $('sp-flow').innerHTML = `<p class="muted">${t().noFlow}</p>`; return; }
    $('sp-flow').innerHTML = notes.flowcharts.map(f => `<section class="flow">
      <h2 class="topic">${md(f.title)}</h2>
      <ol class="flow-steps">${f.steps.map((s, i) => `<li class="flow-step"><span class="flow-num">${i + 1}</span>
        <div><strong>${esc(plain(s.label))}</strong>${s.detail ? `<p>${md(s.detail)}</p>` : ''}</div></li>`).join('')}</ol>
    </section>`).join('');
  }

  /* ---------- Tabs & controls ---------- */
  function selectTab(name) {
    document.querySelectorAll('.smart-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    ['notes', 'tree', 'mind', 'flow', 'text'].forEach(n => { $(`sp-${n}`).hidden = n !== name; });
    if (notes) Analytics.event('smart_tab', { tab: name });
  }

  /* ---------- Downloads ---------- */
  function treeHtml(n) {
    return `<li><strong><u>${esc(plain(n.label))}</u></strong>${n.meaning ? ` — ${md(n.meaning)}` : ''}${n.keywords.length ? ` <em>(${n.keywords.map(esc).join(', ')})</em>` : ''}
      ${n.children.length ? `<ul>${n.children.map(treeHtml).join('')}</ul>` : ''}</li>`;
  }

  function exportHtml() {
    const tx = t();
    const isHi = request.target === 'hi';
    let h = `<h1>${esc(notes.title)}</h1>`;
    if (notes.summary) h += `<h2><u>${tx.overview}</u></h2><p>${md(notes.summary)}</p>`;
    notes.sections.forEach(s => {
      h += `<h2><u>${md(s.heading)}</u>${s.related ? ` <small>(${tx.relatedTag})</small>` : ''}</h2><ul>${s.points.map(p => `<li>${md(p)}</li>`).join('')}</ul>`;
      if (s.keywords.length) h += `<p><em>${tx.keywords}: ${s.keywords.map(esc).join(', ')}</em></p>`;
    });
    h += `<h2><u>${isHi ? 'विषय मानचित्र' : 'Topic map'}</u></h2><ul>${treeHtml(notes.topic_tree)}</ul>`;
    notes.flowcharts.forEach(f => {
      h += `<h2><u>${md(f.title)}</u></h2><ol>${f.steps.map(s => `<li><strong>${esc(plain(s.label))}</strong>${s.detail ? ` — ${md(s.detail)}` : ''}</li>`).join('')}</ol>`;
    });
    if (notes.key_terms.length) {
      h += `<h2><u>${tx.keyTerms}</u></h2><table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>${tx.term}</th><th>${tx.meaning}</th></tr>
        ${notes.key_terms.map(k => `<tr><td><strong>${esc(plain(k.term))}</strong></td><td>${md(k.meaning)}</td></tr>`).join('')}</table>`;
    }
    if (notes.related_topics.length) h += `<h2><u>${tx.related}</u></h2><ul>${notes.related_topics.map(r => `<li><strong>${esc(plain(r.topic))}</strong> — ${md(r.why)}</li>`).join('')}</ul>`;
    if (notes.quick_revision.length) h += `<h2><u>${tx.revision}</u></h2><ul>${notes.quick_revision.map(q => `<li>${md(q)}</li>`).join('')}</ul>`;
    if (notes.clean_text) h += `<h2><u>${isHi ? 'पूरा पाठ' : 'Full text'}</u></h2>${notes.clean_text.split(/\n+/).filter(Boolean).map(p => `<p>${md(p)}</p>`).join('')}`;
    return h;
  }

  function download(filename, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  const fileBase = () => `${(notes.title || 'Smart notes').replace(/[\\/:*?"<>|]+/g, '').slice(0, 80)} - smart notes${request.target === 'hi' ? ' (Hindi)' : ''}`;

  function init(d) {
    deps = d;
    document.querySelector('.smart-tabs').addEventListener('click', e => {
      const b = e.target.closest('.smart-tab');
      if (b && !b.hidden) selectTab(b.dataset.tab);
    });
    $('sp-tree').addEventListener('click', e => {
      const b = e.target.closest('.tree-node');
      if (!b) return;
      const level = +b.dataset.level;
      const node = rowNodes(level)[+b.dataset.i];
      if (!node) return;
      path = path.slice(0, level).concat(node);
      renderTree();
      Analytics.event('topic_map_open', { level });
    });
    $('smartLang').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !request || busy || b.dataset.lang === request.target) return;
      request.target = b.dataset.lang;
      setLang(request.target);
      generate();
    });
    $('smartRetry').addEventListener('click', () => generate());
    $('smartBack').addEventListener('click', () => { if (request && request.back) request.back(); });
    $('smartDoc').addEventListener('click', () => {
      if (!notes) return;
      const html = `<html><head><meta charset="utf-8"><title>${esc(notes.title)}</title><style>
        body{font-family:Calibri,"Nirmala UI","Mangal",sans-serif;font-size:11pt;line-height:1.5}
        h1{font-size:20pt;color:#245a75} h2{font-size:14pt;margin-top:16pt} li{margin:2pt 0}</style></head><body>${exportHtml()}</body></html>`;
      download(`${fileBase()}.doc`, '﻿' + html, 'application/msword');
      Analytics.event('download_smart_notes', { format: 'doc' });
    });
    $('smartPdf').addEventListener('click', () => {
      if (!notes) return;
      $('printArea').innerHTML = `<div class="${request.target === 'hi' ? 'hi' : ''}">${exportHtml()}</div>`;
      deps.toast('In the print window, choose "Save as PDF" as the destination.', 5000);
      Analytics.event('download_smart_notes', { format: 'pdf' });
      setTimeout(() => window.print(), 300);
    });
  }

  return { init, open, get busy() { return busy; } };
})();
