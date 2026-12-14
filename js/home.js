/* Home page: sections fade in on scroll, and visitors' star reviews + comments. */
(() => {
  const $ = id => document.getElementById(id);
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  // The API runs on Vercel; the GitHub Pages copy of the site calls it there.
  const API = isLocal || /vercel\.app$/.test(location.hostname) ? '/api/reviews' : 'https://sunotes-sigma.vercel.app/api/reviews';
  const PAGE = 9;

  /* ---------- Fade sections in as they scroll into view ---------- */
  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { root: $('uploadScreen'), threshold: 0.08 });
    reveals.forEach(el => io.observe(el));
  } else {
    reveals.forEach(el => el.classList.add('in'));
  }
  // The "Continue where you left off" list appears later; make sure it isn't left invisible.
  new MutationObserver(() => { if (!$('recent').hidden) $('recent').classList.add('in'); })
    .observe($('recent'), { attributes: true, attributeFilter: ['hidden'] });

  /* ---------- The two big choice boxes ---------- */
  // Clicking anywhere on the upload box opens the file chooser (the button itself already does).
  $('dropZone').addEventListener('click', e => {
    if (e.target.closest('label, input')) return;
    $('fileInput').click();
  });
  // The record box acts like a button for keyboard users too.
  $('openRecorder').addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('openRecorder').click(); }
  });

  /* ---------- Reviews ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const starsHtml = n => '★★★★★'.split('').map((s, i) => `<span class="${i < Math.round(n) ? '' : 'off'}">★</span>`).join('');
  const when = ts => new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  let shown = 0;

  function cardHtml(r) {
    const initial = (r.name || 'S').trim().charAt(0).toUpperCase();
    return `<article class="review-card">
      <div class="stars" aria-label="${r.stars} out of 5 stars">${starsHtml(r.stars)}</div>
      <p class="review-text">${esc(r.text)}</p>
      <div class="review-who"><span class="review-avatar" aria-hidden="true">${esc(initial)}</span>
        <div><div class="review-name">${esc(r.name)}</div><div class="review-date">${when(r.date)}</div></div></div>
    </article>`;
  }

  function summary(avg, count) {
    $('ratingAvg').textContent = count ? avg.toFixed(1) : '–';
    $('ratingStars').innerHTML = starsHtml(count ? avg : 0);
    $('ratingCount').textContent = count ? `${count} review${count === 1 ? '' : 's'}` : 'No reviews yet';
  }

  async function load(more) {
    try {
      const res = await fetch(`${API}?limit=${PAGE}&offset=${more ? shown : 0}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      const d = await res.json();
      summary(d.average, d.count);
      const html = d.reviews.map(cardHtml).join('');
      if (more) $('reviewList').insertAdjacentHTML('beforeend', html);
      else $('reviewList').innerHTML = html || '<div class="review-empty">No reviews yet. Be the first to share what you think ★</div>';
      shown = (more ? shown : 0) + d.reviews.length;
      $('reviewMore').hidden = !d.hasMore;
    } catch {
      if (!more) $('reviewList').innerHTML = '<div class="review-empty">Reviews could not be loaded right now.</div>';
    }
  }
  $('reviewMore').addEventListener('click', () => load(true));

  /* Star picker */
  const LABELS = ['', 'Poor', 'Okay', 'Good', 'Very good', 'Excellent!'];
  let rating = 0;
  const starBtns = [...$('starPicker').querySelectorAll('button')];
  function paint(n) { starBtns.forEach(b => b.classList.toggle('on', +b.dataset.v <= n)); }
  starBtns.forEach(b => {
    b.addEventListener('mouseenter', () => paint(+b.dataset.v));
    b.addEventListener('click', () => {
      rating = +b.dataset.v;
      paint(rating);
      starBtns.forEach(x => { x.setAttribute('aria-checked', String(+x.dataset.v === rating)); x.classList.remove('pop'); });
      void b.offsetWidth;
      b.classList.add('pop');
      $('starLabel').textContent = LABELS[rating];
    });
  });
  $('starPicker').addEventListener('mouseleave', () => paint(rating));

  $('reviewText').addEventListener('input', () => { $('reviewChars').textContent = $('reviewText').value.length; });

  function message(text, ok) {
    $('reviewMsg').textContent = text;
    $('reviewMsg').className = `review-msg ${ok ? 'ok' : 'err'}`;
  }

  $('reviewForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!rating) { message('Please tap the stars to rate Sunotes.', false); return; }
    const text = $('reviewText').value.trim();
    if (text.length < 3) { message('Please write a short comment.', false); $('reviewText').focus(); return; }
    let vid = 'anon00000000';
    try { vid = localStorage.getItem('sunotes.vid') || vid; } catch { /* ignore */ }
    $('reviewSubmit').disabled = true;
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vid, name: $('reviewName').value, stars: rating, text, hp: $('reviewHp').value }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.message || 'Could not post your review. Please try again.');
      message('Thank you! Your review is now live. 💜', true);
      Analytics.event('review_posted', { stars: rating });
      $('reviewForm').reset();
      $('reviewChars').textContent = '0';
      rating = 0;
      paint(0);
      $('starLabel').textContent = 'Tap to rate';
      load(false);
    } catch (err) {
      message(err instanceof TypeError ? 'Could not reach the server. Check your connection.' : err.message, false);
    } finally {
      $('reviewSubmit').disabled = false;
    }
  });

  load(false);
})();
