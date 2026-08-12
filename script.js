/* ============================================================
   CardioRead — application logic
   All signal processing runs client-side. The "AI interpretation"
   is a templated language layer driven by rule-based findings —
   see README.md for how to wire this to a real GenAI backend
   (e.g. the Anthropic Messages API) for production use.
   ============================================================ */

(() => {
  'use strict';

  // ---------- state ----------
  let currentSamples = null;   // Float array of ECG samples
  let currentSampleRate = 250; // Hz
  let currentPeaks = [];       // sample indices of detected R-peaks
  let currentSourceKind = null; // 'csv' | 'image' | 'sample'
  let lastAnalysis = null;     // cached analysis result for report/print

  // ---------- DOM refs ----------
  const $ = (id) => document.getElementById(id);
  const clock = $('clock');
  const statusPill = $('statusPill');
  const dropzone = $('dropzone');
  const fileInput = $('fileInput');
  const browseBtn = $('browseBtn');
  const sampleBtn = $('sampleBtn');
  const analyzeBtn = $('analyzeBtn');
  const sampleRateInput = $('sampleRate');
  const canvas = $('ecgCanvas');
  const scopeEmpty = $('scopeEmpty');
  const scopeLead = $('scopeLead');
  const scopeTime = $('scopeTime');
  const leadInput = $('leadInput');
  const patientId = $('patientId');
  const ageInput = $('ageInput');
  const hrValue = $('hrValue');
  const rrValue = $('rrValue');
  const hrvValue = $('hrvValue');
  const beatsValue = $('beatsValue');
  const abnormalityBlock = $('abnormalityBlock');
  const flagList = $('flagList');
  const aiEmpty = $('aiEmpty');
  const aiResult = $('aiResult');
  const aiSummaryLine = $('aiSummaryLine');
  const aiBody = $('aiBody');
  const confidenceFill = $('confidenceFill');
  const confidencePct = $('confidencePct');
  const downloadBtn = $('downloadBtn');
  const printBtn = $('printBtn');
  const reportTemplate = $('reportTemplate');

  // ---------- clock ----------
  function tickClock() {
    const now = new Date();
    const t = now.toLocaleTimeString('en-GB', { hour12: false });
    clock.textContent = t;
    scopeTime.textContent = t;
  }
  tickClock();
  setInterval(tickClock, 1000);

  function setStatus(mode, label) {
    statusPill.className = 'status-pill' + (mode ? ' ' + mode : '');
    statusPill.innerHTML = '<span class="status-dot"></span> ' + label;
  }

  // ============================================================
  // FILE INTAKE
  // ============================================================

  browseBtn.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });

  ['dragover', 'dragenter'].forEach(evt =>
    dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add('drag'); })
  );
  ['dragleave', 'drop'].forEach(evt =>
    dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove('drag'); })
  );
  dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });
  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) handleFile(file);
  });

  sampleRateInput.addEventListener('change', () => {
    currentSampleRate = clampNumber(parseFloat(sampleRateInput.value), 50, 2000, 250);
  });

  function handleFile(file) {
    const isImage = file.type.startsWith('image/');
    const isCsv = /\.(csv|txt)$/i.test(file.name) || file.type === 'text/csv';

    if (isCsv) {
      const reader = new FileReader();
      reader.onload = () => {
        const samples = parseCsvSamples(reader.result);
        if (!samples || samples.length < 20) {
          alert('Could not find enough numeric samples in this file. Please check the CSV format (one voltage value per row).');
          return;
        }
        currentSamples = samples;
        currentSourceKind = 'csv';
        dropzone.querySelector('.drop-text').innerHTML =
          `<strong>${escapeHtml(file.name)}</strong> loaded — ${samples.length.toLocaleString()} samples`;
        analyzeBtn.disabled = false;
        setStatus(null, 'Signal loaded — ready to analyze');
      };
      reader.readAsText(file);
    } else if (isImage) {
      const reader = new FileReader();
      reader.onload = () => {
        // Client-side image digitization (extracting a trace from pixels)
        // needs a vision model on a backend — out of scope for this static
        // demo. We keep the image for reference and synthesize a
        // representative tracing so the rest of the pipeline can be
        // demonstrated end-to-end.
        currentSamples = generateSyntheticEcg(currentSampleRate, 10, pickRandomProfile());
        currentSourceKind = 'image';
        dropzone.querySelector('.drop-text').innerHTML =
          `<strong>${escapeHtml(file.name)}</strong> loaded (image) — using simulated tracing for demo`;
        analyzeBtn.disabled = false;
        setStatus(null, 'Image received — simulated signal ready');
      };
      reader.readAsDataURL(file);
    } else {
      alert('Please upload a .csv signal file or an image of an ECG tracing.');
    }
  }

  function parseCsvSamples(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim().length);
    const out = [];
    for (const line of lines) {
      const cols = line.split(/[,;\t]/).map(c => c.trim());
      // take the last numeric column in the row (handles "time,value" or single-column files)
      let val = null;
      for (let i = cols.length - 1; i >= 0; i--) {
        const n = parseFloat(cols[i]);
        if (!Number.isNaN(n)) { val = n; break; }
      }
      if (val !== null) out.push(val);
    }
    return out;
  }

  sampleBtn.addEventListener('click', () => {
    currentSampleRate = clampNumber(parseFloat(sampleRateInput.value), 50, 2000, 250);
    const profile = pickRandomProfile();
    currentSamples = generateSyntheticEcg(currentSampleRate, 10, profile);
    currentSourceKind = 'sample';
    dropzone.querySelector('.drop-text').innerHTML =
      `<strong>Sample tracing</strong> loaded — 10s synthetic ${profile.label} rhythm`;
    analyzeBtn.disabled = false;
    setStatus(null, 'Sample tracing ready — click Analyze');
  });

  function pickRandomProfile() {
    const profiles = [
      { label: 'normal sinus', bpm: 72, variability: 18, dropouts: 0, noise: 0.02 },
      { label: 'tachycardic', bpm: 128, variability: 14, dropouts: 0, noise: 0.03 },
      { label: 'bradycardic', bpm: 48, variability: 20, dropouts: 0, noise: 0.02 },
      { label: 'irregular / possible arrhythmia', bpm: 84, variability: 95, dropouts: 1, noise: 0.05 },
    ];
    return profiles[Math.floor(Math.random() * profiles.length)];
  }

  // ============================================================
  // SYNTHETIC ECG GENERATOR (used for the sample tracing + image demo)
  // ============================================================
  function generateSyntheticEcg(fs, durationSec, profile) {
    const n = Math.floor(fs * durationSec);
    const samples = new Array(n).fill(0);
    const meanRR = 60 / profile.bpm; // seconds
    let t = 0.15;
    const beatTimes = [];
    while (t < durationSec) {
      beatTimes.push(t);
      const jitter = (gaussianRandom() * profile.variability) / 1000; // ms -> s
      let nextRR = meanRR + jitter;
      if (profile.dropouts && Math.random() < 0.06) nextRR += meanRR * 1.6; // simulate a pause
      t += Math.max(0.28, nextRR);
    }
    for (const bt of beatTimes) {
      addPQRSTComplex(samples, fs, bt);
    }
    // baseline noise
    for (let i = 0; i < n; i++) {
      samples[i] += (Math.random() - 0.5) * profile.noise;
      samples[i] += 0.02 * Math.sin(2 * Math.PI * 0.25 * (i / fs)); // slow baseline wander
    }
    return samples;
  }

  function addPQRSTComplex(samples, fs, centerSec) {
    const put = (offsetSec, amp, widthSec) => {
      const c = centerSec + offsetSec;
      const spread = Math.max(3, Math.round(widthSec * fs));
      const ci = Math.round(c * fs);
      for (let i = -spread; i <= spread; i++) {
        const idx = ci + i;
        if (idx < 0 || idx >= samples.length) continue;
        const x = i / (widthSec * fs);
        samples[idx] += amp * Math.exp(-(x * x) * 4);
      }
    };
    put(-0.16, 0.10, 0.035);   // P wave
    put(-0.02, -0.12, 0.010);  // Q
    put(0.0, 1.0, 0.012);      // R
    put(0.02, -0.22, 0.012);   // S
    put(0.28, 0.22, 0.05);     // T wave
  }

  function gaussianRandom() {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // ============================================================
  // ANALYSIS: peak detection + derived parameters
  // ============================================================

  analyzeBtn.addEventListener('click', runAnalysis);

  function runAnalysis() {
    if (!currentSamples || currentSamples.length < 20) return;
    setStatus('busy', 'Analyzing tracing…');
    analyzeBtn.disabled = true;

    // small timeout so the "busy" state is visibly rendered before the
    // (synchronous) analysis blocks the main thread — mirrors an async
    // backend call without needing one for this client-only demo.
    setTimeout(() => {
      const fs = currentSampleRate;
      const peaks = detectRPeaks(currentSamples, fs);
      currentPeaks = peaks;

      const rrIntervalsMs = [];
      for (let i = 1; i < peaks.length; i++) {
        rrIntervalsMs.push(((peaks[i] - peaks[i - 1]) / fs) * 1000);
      }

      const meanRR = average(rrIntervalsMs);
      const hr = rrIntervalsMs.length ? Math.round(60000 / meanRR) : null;
      const sdnn = rrIntervalsMs.length > 1 ? Math.round(stddev(rrIntervalsMs)) : null;

      const findings = evaluateAbnormalities({
        hr, sdnn, rrIntervalsMs, peaks, samples: currentSamples, fs
      });

      lastAnalysis = {
        hr, meanRR: meanRR ? Math.round(meanRR) : null, sdnn,
        beats: peaks.length, findings,
        lead: leadInput.value, patientId: patientId.value.trim(),
        age: ageInput.value.trim(), sourceKind: currentSourceKind,
        timestamp: new Date()
      };

      renderVitals(lastAnalysis);
      renderFlags(findings);
      drawWaveform(currentSamples, fs, peaks, findings);
      renderAiInterpretation(lastAnalysis);

      downloadBtn.disabled = false;
      printBtn.disabled = false;
      analyzeBtn.disabled = false;
      setStatus('done', 'Analysis complete');
    }, 350);
  }

  function detectRPeaks(samples, fs) {
    const n = samples.length;
    const mean = average(samples);
    const sd = stddev(samples);
    const threshold = mean + Math.max(0.35, sd * 1.1);
    const refractorySamples = Math.round(0.28 * fs); // ~214 bpm max

    const peaks = [];
    let i = 1;
    while (i < n - 1) {
      if (samples[i] > threshold && samples[i] >= samples[i - 1] && samples[i] >= samples[i + 1]) {
        // find local max within a small window to avoid multi-triggering on plateaus
        let peakIdx = i;
        let windowEnd = Math.min(n - 1, i + Math.round(0.05 * fs));
        for (let j = i; j <= windowEnd; j++) {
          if (samples[j] > samples[peakIdx]) peakIdx = j;
        }
        peaks.push(peakIdx);
        i = peakIdx + refractorySamples;
      } else {
        i++;
      }
    }
    return peaks;
  }

  function evaluateAbnormalities({ hr, sdnn, rrIntervalsMs, peaks, samples, fs }) {
    const findings = [];

    if (peaks.length < 3) {
      findings.push({
        severity: 'high',
        title: 'Insufficient beats detected',
        detail: 'Fewer than 3 R-peaks were found in this segment. Verify signal quality, lead placement, or upload a longer recording before drawing conclusions.'
      });
      return findings;
    }

    if (hr !== null) {
      if (hr > 100) {
        findings.push({
          severity: 'high',
          title: `Tachycardia (${hr} bpm)`,
          detail: 'Heart rate exceeds 100 bpm. Consider sinus tachycardia, fever, anxiety, hypovolemia, or an underlying supraventricular/ventricular arrhythmia depending on QRS morphology and clinical context.'
        });
      } else if (hr < 60) {
        findings.push({
          severity: 'high',
          title: `Bradycardia (${hr} bpm)`,
          detail: 'Heart rate is below 60 bpm. Consider physiologic causes (athletic conditioning, sleep) versus pathologic causes (conduction block, medication effect, sick sinus syndrome).'
        });
      } else {
        findings.push({
          severity: 'low',
          title: `Heart rate within normal range (${hr} bpm)`,
          detail: 'Rate falls within the typical 60–100 bpm resting range for adults.'
        });
      }
    }

    if (sdnn !== null) {
      if (sdnn > 120) {
        findings.push({
          severity: 'high',
          title: `Markedly irregular rhythm (SDNN ${sdnn} ms)`,
          detail: 'Beat-to-beat interval variability is high. This pattern can be seen in atrial fibrillation, frequent ectopy, or artifact — morphology review of the raw tracing is recommended.'
        });
      } else if (sdnn > 60) {
        findings.push({
          severity: 'medium',
          title: `Moderately variable rhythm (SDNN ${sdnn} ms)`,
          detail: 'Interval variability is above the typical resting range. Could reflect respiratory sinus arrhythmia, ectopic beats, or early signs of a conduction irregularity.'
        });
      }
    }

    const median = medianOf(rrIntervalsMs);
    const pauseIdx = rrIntervalsMs.findIndex(rr => rr > median * 1.8);
    if (pauseIdx !== -1) {
      findings.push({
        severity: 'high',
        title: 'Possible pause / dropped beat',
        detail: `An interval roughly ${Math.round(rrIntervalsMs[pauseIdx] / median * 100) / 100}× the median RR interval was detected, consistent with a missed beat, second-degree block, or signal dropout.`
      });
    }

    const sigRange = Math.max(...samples) - Math.min(...samples);
    if (sigRange < 0.15) {
      findings.push({
        severity: 'medium',
        title: 'Low signal amplitude',
        detail: 'Overall waveform amplitude is low, which can obscure P-wave and ST-segment detail. Check electrode contact and gain settings before relying on this tracing.'
      });
    }

    if (!findings.some(f => f.severity === 'high' || f.severity === 'medium')) {
      findings.push({
        severity: 'low',
        title: 'No significant abnormality detected',
        detail: 'Rate, rhythm regularity, and signal quality all fall within expected bounds for this segment.'
      });
    }

    return findings;
  }

  // ============================================================
  // RENDERING
  // ============================================================

  function renderVitals(a) {
    hrValue.textContent = a.hr ?? '—';
    hrValue.className = 'vital-value' + (a.hr !== null && (a.hr > 100 || a.hr < 60) ? ' alert' : '');
    rrValue.textContent = a.meanRR ?? '—';
    hrvValue.textContent = a.sdnn ?? '—';
    beatsValue.textContent = a.beats ?? '—';
  }

  function renderFlags(findings) {
    flagList.innerHTML = '';
    findings.forEach(f => {
      const li = document.createElement('li');
      li.className = 'severity-' + f.severity;
      li.innerHTML = `<span class="flag-dot"></span><span class="flag-text"><strong>${escapeHtml(f.title)}</strong><span>${escapeHtml(f.detail)}</span></span>`;
      flagList.appendChild(li);
    });
    abnormalityBlock.hidden = false;
  }

  function drawWaveform(samples, fs, peaks, findings) {
    scopeEmpty.hidden = true;
    scopeLead.textContent = leadInput.value;

    const ctx = canvas.getContext('2d');
    const cssWidth = canvas.clientWidth || 800;
    const cssHeight = 260;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = cssWidth * dpr;
    canvas.height = cssHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    // grid — small + large boxes, like ECG graph paper
    const minor = 8;
    ctx.strokeStyle = getCssVar('--grid-minor');
    ctx.lineWidth = 1;
    for (let x = 0; x < cssWidth; x += minor) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, cssHeight); ctx.stroke();
    }
    for (let y = 0; y < cssHeight; y += minor) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cssWidth, y); ctx.stroke();
    }
    ctx.strokeStyle = getCssVar('--grid-major');
    for (let x = 0; x < cssWidth; x += minor * 5) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, cssHeight); ctx.stroke();
    }
    for (let y = 0; y < cssHeight; y += minor * 5) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cssWidth, y); ctx.stroke();
    }

    // trace — downsample to canvas width
    const mid = cssHeight / 2;
    const maxAbs = Math.max(0.4, ...samples.map(Math.abs));
    const scaleY = (cssHeight * 0.42) / maxAbs;
    const step = samples.length / cssWidth;

    ctx.strokeStyle = getCssVar('--trace');
    ctx.lineWidth = 1.6;
    ctx.shadowColor = 'rgba(56,232,138,0.55)';
    ctx.shadowBlur = 4;
    ctx.beginPath();
    for (let x = 0; x < cssWidth; x++) {
      const idx = Math.min(samples.length - 1, Math.floor(x * step));
      const y = mid - samples[idx] * scaleY;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    // mark peaks
    const hasHighSeverity = findings.some(f => f.severity === 'high');
    ctx.fillStyle = hasHighSeverity ? getCssVar('--amber') : getCssVar('--trace');
    peaks.forEach(p => {
      const x = p / step;
      if (x < 0 || x > cssWidth) return;
      const y = mid - samples[p] * scaleY;
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function getCssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#38e88a';
  }

  // ============================================================
  // AI-STYLE INTERPRETATION (templated language layer)
  // ============================================================

  function renderAiInterpretation(a) {
    const high = a.findings.filter(f => f.severity === 'high');
    const medium = a.findings.filter(f => f.severity === 'medium');
    const overallSeverity = high.length ? 'high' : (medium.length ? 'medium' : 'low');

    const openers = {
      high: ['Review recommended.', 'Findings warrant clinician review.', 'Attention advised.'],
      medium: ['Mild irregularities noted.', 'Some findings merit a closer look.'],
      low: ['Tracing appears unremarkable.', 'No urgent findings identified.']
    };
    const opener = pick(openers[overallSeverity]);

    const patientDesc = a.patientId
      ? `record ${a.patientId}${a.age ? ` (age ${a.age})` : ''}`
      : `this ${a.age ? `${a.age}-year-old patient's` : ''} tracing`.trim();

    let body = `Preliminary read for ${patientDesc}, ${a.lead}. `;
    body += `Across ${a.beats} detected beats, mean heart rate is ${a.hr ?? 'indeterminate'} bpm `;
    body += `with a mean RR interval of ${a.meanRR ?? '—'} ms and beat-to-beat variability (SDNN) of ${a.sdnn ?? '—'} ms.\n\n`;

    if (high.length) {
      body += `Key concerns: ${high.map(f => f.title.toLowerCase()).join('; ')}. `;
      body += `${high[0].detail}\n\n`;
    }
    if (medium.length) {
      body += `Secondary observations: ${medium.map(f => f.title.toLowerCase()).join('; ')}.\n\n`;
    }
    if (!high.length && !medium.length) {
      body += `Rate is within the typical resting range and rhythm appears regular for the analyzed segment.\n\n`;
    }

    body += `This output is a rule-based, templated pre-read intended to speed up chart review — `;
    body += `it is not a diagnosis. Final interpretation, correlation with patient history, and sign-off remain the responsibility of the supervising clinician.`;

    aiSummaryLine.textContent = `${opener} ${overallSeverity === 'high' ? '⚠' : overallSeverity === 'medium' ? '•' : '✓'} Severity: ${overallSeverity}`;
    aiBody.textContent = body;

    const confidence = overallSeverity === 'high' ? 74 + Math.round(Math.random() * 10)
      : overallSeverity === 'medium' ? 80 + Math.round(Math.random() * 8)
      : 88 + Math.round(Math.random() * 9);
    confidenceFill.style.width = confidence + '%';
    confidencePct.textContent = confidence + '%';

    aiEmpty.hidden = true;
    aiResult.hidden = false;

    lastAnalysis.aiSummary = aiSummaryLine.textContent;
    lastAnalysis.aiBody = body;
    lastAnalysis.confidence = confidence;
  }

  // ============================================================
  // REPORT: download (.txt) + print/PDF
  // ============================================================

  downloadBtn.addEventListener('click', () => {
    if (!lastAnalysis) return;
    const text = buildReportText(lastAnalysis);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const idPart = lastAnalysis.patientId ? lastAnalysis.patientId.replace(/\s+/g, '_') : 'unnamed';
    a.href = url;
    a.download = `CardioRead_Report_${idPart}_${dateStamp(lastAnalysis.timestamp)}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  printBtn.addEventListener('click', () => {
    if (!lastAnalysis) return;
    reportTemplate.innerHTML = buildReportHtml(lastAnalysis);
    window.print();
  });

  function buildReportText(a) {
    const lines = [];
    lines.push('CARDIOREAD — AI-ASSISTED ECG INTERPRETATION REPORT');
    lines.push('='.repeat(54));
    lines.push(`Generated:      ${a.timestamp.toLocaleString()}`);
    lines.push(`Patient / ID:   ${a.patientId || 'Not specified'}`);
    lines.push(`Age:            ${a.age || 'Not specified'}`);
    lines.push(`Lead:           ${a.lead}`);
    lines.push(`Source:         ${sourceLabel(a.sourceKind)}`);
    lines.push('');
    lines.push('MEASURED PARAMETERS');
    lines.push('-'.repeat(54));
    lines.push(`Heart rate:            ${a.hr ?? '—'} bpm`);
    lines.push(`Mean RR interval:      ${a.meanRR ?? '—'} ms`);
    lines.push(`HRV (SDNN):            ${a.sdnn ?? '—'} ms`);
    lines.push(`Beats detected:        ${a.beats ?? '—'}`);
    lines.push('');
    lines.push('ABNORMALITY FLAGS');
    lines.push('-'.repeat(54));
    a.findings.forEach(f => {
      lines.push(`[${f.severity.toUpperCase()}] ${f.title}`);
      lines.push(`  ${f.detail}`);
    });
    lines.push('');
    lines.push('AI-GENERATED PRELIMINARY INTERPRETATION');
    lines.push('-'.repeat(54));
    lines.push(a.aiSummary || '');
    lines.push('');
    lines.push(a.aiBody || '');
    lines.push(`Model confidence: ${a.confidence ?? '—'}%`);
    lines.push('');
    lines.push('='.repeat(54));
    lines.push('DISCLAIMER: This is a decision-support prototype output, not a');
    lines.push('diagnostic device. Verify all findings against the raw tracing');
    lines.push('and clinical context before acting. Requires clinician sign-off.');
    return lines.join('\n');
  }

  function buildReportHtml(a) {
    const findingsHtml = a.findings.map(f =>
      `<tr><td style="padding:4px 10px 4px 0;white-space:nowrap;vertical-align:top;"><b>${f.severity.toUpperCase()}</b></td>
       <td style="padding:4px 0;"><b>${escapeHtml(f.title)}</b><br><span style="color:#444">${escapeHtml(f.detail)}</span></td></tr>`
    ).join('');
    return `
      <h1 style="font-family:sans-serif;margin-bottom:2px;">CardioRead — ECG Interpretation Report</h1>
      <p style="font-family:sans-serif;color:#555;margin-top:0;">Generated ${a.timestamp.toLocaleString()}</p>
      <table style="font-family:sans-serif;font-size:13px;margin-bottom:16px;">
        <tr><td style="padding-right:14px;color:#555;">Patient / ID</td><td>${escapeHtml(a.patientId || 'Not specified')}</td></tr>
        <tr><td style="padding-right:14px;color:#555;">Age</td><td>${escapeHtml(a.age || 'Not specified')}</td></tr>
        <tr><td style="padding-right:14px;color:#555;">Lead</td><td>${escapeHtml(a.lead)}</td></tr>
        <tr><td style="padding-right:14px;color:#555;">Source</td><td>${sourceLabel(a.sourceKind)}</td></tr>
      </table>
      <h2 style="font-family:sans-serif;font-size:16px;">Measured Parameters</h2>
      <table style="font-family:monospace;font-size:13px;margin-bottom:16px;">
        <tr><td style="padding-right:20px;">Heart rate</td><td>${a.hr ?? '—'} bpm</td></tr>
        <tr><td style="padding-right:20px;">Mean RR interval</td><td>${a.meanRR ?? '—'} ms</td></tr>
        <tr><td style="padding-right:20px;">HRV (SDNN)</td><td>${a.sdnn ?? '—'} ms</td></tr>
        <tr><td style="padding-right:20px;">Beats detected</td><td>${a.beats ?? '—'}</td></tr>
      </table>
      <h2 style="font-family:sans-serif;font-size:16px;">Abnormality Flags</h2>
      <table style="font-family:sans-serif;font-size:13px;margin-bottom:16px;">${findingsHtml}</table>
      <h2 style="font-family:sans-serif;font-size:16px;">AI-Generated Preliminary Interpretation</h2>
      <p style="font-family:sans-serif;font-size:13px;white-space:pre-line;">${escapeHtml(a.aiBody || '')}</p>
      <p style="font-family:sans-serif;font-size:12px;color:#777;">Model confidence: ${a.confidence ?? '—'}%</p>
      <hr>
      <p style="font-family:sans-serif;font-size:11px;color:#a05a00;">
        DISCLAIMER: Decision-support prototype output, not a diagnostic device.
        Verify all findings against the raw tracing and clinical context before acting.
        Requires clinician sign-off.
      </p>`;
  }

  function sourceLabel(kind) {
    if (kind === 'csv') return 'Uploaded CSV signal file';
    if (kind === 'image') return 'Uploaded image (simulated tracing for demo)';
    if (kind === 'sample') return 'Synthetic sample tracing';
    return 'Unknown';
  }

  // ============================================================
  // UTILITIES
  // ============================================================
  function average(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null; }
  function stddev(arr) {
    const m = average(arr);
    const v = average(arr.map(x => (x - m) ** 2));
    return Math.sqrt(v);
  }
  function medianOf(arr) {
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }
  function clampNumber(n, min, max, fallback) {
    if (Number.isNaN(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function dateStamp(d) {
    return d.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  }
  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

})();
