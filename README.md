# CardioRead — AI-Based ECG Interpretation Assistant

A GenAI-styled web console that ingests ECG data, analyzes heart rate and
waveform parameters, flags possible abnormalities, and produces a
preliminary, plain-language interpretation with a downloadable report —
built to speed up (not replace) clinician review of ECG tracings.

## Problem statement

Cardiac monitoring produces large amounts of ECG data, making manual
interpretation time-consuming. This project designs a GenAI website that
analyzes ECG parameters, identifies possible abnormalities, and generates
an easy-to-understand preliminary interpretation for healthcare
professionals.

## Features

| Feature | Implementation |
|---|---|
| ECG data / image upload | Drag-and-drop or file picker for `.csv` signal files and reference images |
| Heart-rate & waveform analysis | Client-side R-peak detection, RR intervals, mean HR, HRV (SDNN) |
| Abnormality identification | Rule-based checks: tachycardia, bradycardia, irregular rhythm / high HRV, dropped-beat pauses, low signal amplitude |
| AI-generated interpretation | Templated natural-language summary assembled from the rule-based findings, with a confidence indicator |
| Downloadable report | One-click `.txt` report download, plus a print-optimized view for "Save as PDF" |

## Running it

No build step or server required.

1. Unzip the project.
2. Open `index.html` directly in a modern browser (Chrome, Edge, Firefox, Safari).
3. Either:
   - Click **"Load a sample tracing instead"** to try it instantly with a synthetic signal, or
   - Upload `sample_ecg.csv` (included) via the drop zone, or
   - Upload your own CSV: one voltage sample per row (an optional header row and an optional leading time column are both fine — the parser takes the last numeric column of each line).
4. Set the sampling rate (default 250 Hz) to match your file, then click **Analyze ECG**.
5. Review the vitals, waveform, and flagged findings, then **Download Report** or **Print / Save as PDF**.

Everything runs locally in the browser — no data is uploaded to a server.

## Project structure

```
ecg-assistant/
├── index.html      # page structure and layout
├── style.css        # clinical-monitor visual design (dark theme, phosphor trace, grid paper)
├── script.js         # signal parsing, peak detection, rule engine, templated interpretation, report generation
├── sample_ecg.csv    # 10 s / 250 Hz synthetic normal-sinus tracing for quick testing
└── README.md
```

## How the analysis works

1. **Parsing** — CSV rows are read as raw voltage samples (mV). Uploaded
   images are kept for reference; true image-to-signal digitization needs
   a vision model, so the demo substitutes a synthetic tracing so the rest
   of the pipeline can still be exercised end to end (clearly labeled in
   the UI and in the report).
2. **R-peak detection** — an adaptive threshold (`mean + k·SD`) combined
   with a refractory window (~280 ms) locates R-peaks in the signal.
3. **Parameters** — RR intervals, mean heart rate, and HRV (SDNN) are
   derived from the detected peaks.
4. **Rule engine** — thresholds flag tachycardia (>100 bpm), bradycardia
   (<60 bpm), elevated beat-to-beat variability, probable pauses/dropped
   beats, and poor signal quality.
5. **Templated interpretation** — the findings are assembled into a
   structured, plain-language preliminary read with a simulated
   confidence score.

## Connecting a real GenAI model (optional extension)

The interpretation layer in `renderAiInterpretation()` in `script.js` is
intentionally template-based so the whole app runs as static files with
no API key or backend. To generate the interpretation with a real
language model instead:

1. Stand up a small backend endpoint (e.g. a serverless function) that
   accepts the computed parameters (`hr`, `sdnn`, `meanRR`, `findings`, …)
   as JSON.
2. From that endpoint, call the Anthropic Messages API
   (`https://docs.claude.com`) with a prompt containing those parameters
   and ask for a clinician-facing summary.
3. Replace the body-building logic in `renderAiInterpretation()` with a
   `fetch()` call to your endpoint, and render the returned text instead
   of the local template.

Keep any real API key server-side — never embed it in client-side code.

## Important limitations

- This is an academic/demo prototype: peak detection and rule thresholds
  are simplified and **not clinically validated**.
- It is not a diagnostic device and must not be used for real patient
  care without review, validation, and sign-off from qualified
  clinicians and appropriate regulatory clearance.
- Image-based ECG digitization is simulated in this build, not real
  computer vision.

## Suggested report/presentation angle for coursework

- Section 1: Problem motivation (data volume vs. manual review time)
- Section 2: System architecture (input → signal processing → rule
  engine → language layer → report)
- Section 3: Algorithms used (adaptive thresholding peak detection, SDNN)
- Section 4: Screens/UI walkthrough
- Section 5: Validation approach and limitations
- Section 6: Future work (real GenAI backend, ML-based arrhythmia
  classification, image digitization via CV, multi-lead support)
