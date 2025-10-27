// ==UserScript==
// @name         Study Helper — Extract & Explain (Safe, Gemini-ready)
// @version      1.2
// @description  Extract visible question text, read it aloud, and (on request) ask Gemini for a concise educational explanation. DOES NOT auto-answer, click, or submit anything. API calls blocked on common exam domains.
// @author       ConvertedSafeVersion
// @match        https://docs.google.com/forms/*
// @match        https://forms.gle/*
// @match        https://quizizz.com/*
// @match        https://kahoot.it/*
// @match        https://kahoot.com/*
// @match        https://wayground.com/*
// @match        https://*.exam.net/*
// @match        https://*.classmarker.com/*
// @match        *://*/*
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  /* ============================
     CONFIG - edit if desired
     ============================ */

  // Domains where LLM/API calls are refused for safety
  const BLOCKED_DOMAINS_FOR_API = [
    "quizizz.com","kahoot.it","kahoot.com","wayground.com",
    "exam.net","examsoft.com","proctoru.com","mettl.com","classmarker.com",
    "schoology.com","canvas.instructure.com"
  ];

  // Where to look for likely question text (tweak if needed)
  const QUESTION_SELECTORS = [
    '#questionText', '.question', '.question-text', '.q-text',
    'h1','h2','h3','label','.prompt','.stem','p','div[data-cy="question"]'
  ];

  const MIN_QUESTION_LENGTH = 12;
  const API_TIMEOUT_MS = 25000; // timeout for API requests

  /* ============================
     UTILS
     ============================ */

  function hostIsBlocked() {
    const host = location.hostname.replace(/^www\./,'').toLowerCase();
    return BLOCKED_DOMAINS_FOR_API.some(d => host.includes(d));
  }

  function safeText(s){ return (s||'').replace(/\s+/g,' ').trim(); }

  function findQuestionCandidates() {
    const found = [];
    QUESTION_SELECTORS.forEach(sel => {
      try {
        document.querySelectorAll(sel).forEach(el => {
          if (!el) return;
          if (!(el.offsetWidth || el.offsetHeight || el.getClientRects().length)) return; // not visible
          const t = safeText(el.innerText || el.textContent || '');
          if (t.length >= MIN_QUESTION_LENGTH) found.push({ el, text: t });
        });
      } catch (e) { /* selector error ignored */ }
    });
    // dedupe by text
    const unique = [];
    const seen = new Set();
    for (const it of found) {
      if (!seen.has(it.text)) { seen.add(it.text); unique.push(it); }
    }
    return unique;
  }

  function speak(text, opts = {}) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    if (opts.rate) u.rate = opts.rate;
    window.speechSynthesis.speak(u);
  }

  /* ============================
     UI
     ============================ */

  function createUI() {
    if (document.getElementById('study-helper-root')) return;
    const root = document.createElement('div');
    root.id = 'study-helper-root';
    root.style.cssText = `
      position:fixed; right:12px; bottom:12px; z-index:2147483647;
      font-family: Inter, Arial, Helvetica, sans-serif; font-size:13px;
    `;
    root.innerHTML = `
      <div style="width:340px; max-width:calc(100% - 24px); background:#fff;border:1px solid #ddd;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,0.12);overflow:hidden;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:10px;border-bottom:1px solid #f0f0f0;">
          <strong>Study Helper</strong>
          <div style="display:flex;gap:6px;align-items:center;">
            <button id="sh-set-key" title="Set API key" style="cursor:pointer">Set Key</button>
            <button id="sh-clear-key" title="Clear stored key" style="cursor:pointer">Clear Key</button>
            <button id="sh-close" title="Close" style="cursor:pointer">✕</button>
          </div>
        </div>
        <div style="padding:10px;">
          <div style="margin-bottom:8px"><small>Host: <span id="sh-host">${location.hostname}</span></small></div>
          <div style="display:flex;gap:6px;margin-bottom:8px;">
            <button id="sh-scan">Scan Page</button>
            <button id="sh-explain">Explain (LLM)</button>
            <button id="sh-read">Read Aloud</button>
          </div>
          <div id="sh-list" style="max-height:220px;overflow:auto;border:1px dashed #eee;padding:6px;border-radius:6px;background:#fafafa;"></div>
          <div style="margin-top:8px;font-size:12px;color:#666;">
            For study/accessibility only. The script <strong>will not</strong> click/fill/submit answers. API calls blocked on some exam domains.
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(root);

    document.getElementById('sh-close').onclick = () => root.remove();
    document.getElementById('sh-scan').onclick = () => {
      const items = findQuestionCandidates();
      renderList(items);
      if (!items.length) alert('No likely question text found on this page.');
    };
    document.getElementById('sh-read').onclick = () => {
      const items = findQuestionCandidates();
      if (!items.length) return alert('No question detected.');
      const first = items[0];
      first.el.scrollIntoView({behavior:'smooth', block:'center'});
      speak(first.text);
    };
    document.getElementById('sh-set-key').onclick = () => {
      const existing = sessionStorage.getItem('study_helper_gemini') || '';
      const k = prompt('Paste your Google Generative (Gemini) API key (session only). Do NOT paste long-lived keys on public/shared devices. Leave blank to cancel.', existing);
      if (k === null) return;
      if (k.trim() === '') {
        alert('No key set.');
        return;
      }
      sessionStorage.setItem('study_helper_gemini', k.trim());
      alert('API key stored in sessionStorage for this tab. It will be cleared when you close the tab.');
    };
    document.getElementById('sh-clear-key').onclick = () => {
      sessionStorage.removeItem('study_helper_gemini');
      alert('Stored key removed from sessionStorage.');
    };
    document.getElementById('sh-explain').onclick = async () => {
      const items = findQuestionCandidates();
      if (!items.length) return alert('No question detected.');
      const first = items[0];

      if (hostIsBlocked()) {
        return alert('LLM/API calls are disabled on this site for safety.');
      }

      // Get API key from sessionStorage (or prompt)
      let apiKey = sessionStorage.getItem('study_helper_gemini') || '';
      if (!apiKey) {
        apiKey = prompt('Paste your Google Generative (Gemini) API key for a one-time call. Leave blank to cancel.');
        if (!apiKey) return;
      }

      // Build concise study prompt (explanatory, not answer-clicking)
      const promptText = `You are a helpful tutor. Provide a concise, educational explanation for the question below. Keep it short and focused on understanding; do NOT provide steps to bypass any exam interface or instructions to interact with the website. If it's multiple choice, give a brief explanation of how to decide, but do not instruct clicks.\n\nQUESTION:\n${first.text}\n\nProvide a short explanation (1-3 short paragraphs).`;

      try {
        const apiUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=' + encodeURIComponent(apiKey);
        const body = { contents: [{ parts: [{ text: promptText }] }] };
        const controller = new AbortController();
        const timer = setTimeout(()=>controller.abort(), API_TIMEOUT_MS);

        const resp = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal
        });
        clearTimeout(timer);

        if (!resp.ok) {
          const txt = await resp.text().catch(()=>resp.statusText);
          alert('API error: ' + resp.status + ' ' + resp.statusText + '\n' + txt + '\n\nIf you see a CORS error, the browser blocked the request — use a local proxy or run the request from a backend.');
          return;
        }

        const data = await resp.json();
        const text = (data?.candidates?.[0]?.content?.parts?.[0]?.text) ||
                     (data?.output?.[0]?.content?.text) ||
                     JSON.stringify(data).slice(0,2000);

        showResult(first.text, String(text).trim());
        // optionally store key if not already stored
        if (!sessionStorage.getItem('study_helper_gemini')) {
          const save = confirm('Save this API key in sessionStorage for this tab? (Recommended for repeated study; will be cleared when tab closes)');
          if (save) sessionStorage.setItem('study_helper_gemini', apiKey);
        }
      } catch (err) {
        if (err.name === 'AbortError') alert('Request timed out.');
        else alert('Request failed: ' + (err.message || err));
        console.error(err);
      }
    };
  }

  function renderList(items) {
    const list = document.getElementById('sh-list');
    if (!list) return;
    list.innerHTML = '';
    if (!items.length) {
      list.innerHTML = '<div style="color:#888">No detected question-like text. Try Scan on a page with clear questions.</div>';
      return;
    }
    items.forEach((it, idx) => {
      const d = document.createElement('div');
      d.style.padding = '6px';
      d.style.borderBottom = '1px solid #f4f4f4';
      d.style.cursor = 'pointer';
      d.innerHTML = `<div style="font-weight:600">${truncate(it.text, 160)}</div><div style="font-size:12px;color:#666">#${idx+1}</div>`;
      d.onclick = () => {
        it.el.scrollIntoView({behavior:'smooth', block:'center'});
        speak(it.text);
      };
      list.appendChild(d);
    });
  }

  function truncate(s, n) { return s.length > n ? s.slice(0, n-1) + '…' : s; }

  function showResult(question, explanation) {
    const w = window.open('', '_blank', 'noopener,noreferrer,width=700,height=520');
    const content = `Question:\n${question}\n\nExplanation (study):\n${explanation}`;
    if (w) {
      w.document.title = 'Study Explanation';
      const pre = w.document.createElement('pre');
      pre.style.whiteSpace = 'pre-wrap';
      pre.style.padding = '12px';
      pre.style.fontFamily = 'Arial,Helvetica,sans-serif';
      pre.style.fontSize = '14px';
      pre.textContent = content;
      w.document.body.appendChild(pre);
    } else {
      alert(content);
    }
    // speak a short snippet
    const speakText = explanation.length > 220 ? explanation.slice(0,220) + '... (see opened tab for full text)' : explanation;
    speak(speakText);
  }

  /* ============================
     INIT
     ============================ */

  setTimeout(createUI, 800);

})();
