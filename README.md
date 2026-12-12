# ECEG-3174 Communication Systems Simulator

Interactive browser-based communication systems laboratory for **ECEG-3174: Introduction to Communication Systems** (Addis Ababa University, School of Electrical and Computer Engineering). Every simulation, measurement, media pipeline, and automated verification check runs locally in the browser and in Node.js with zero external backend dependencies.

- **Deployed URL:** [DEPLOYED_URL]
- **Conventions:** All frequencies are expressed in **Hz** (never angular rad/s in UI or APIs; FM sensitivity supports Hz/V and rad/s/V conversion via `1 / (2*pi)`) and all signal/noise powers assume a normalized **1 ohm** load.

---

## Commands (Install, Run, Lint, Test, Build, Preview)

Prerequisites: **Node.js 20+** and **npm**.

```bash
# Install dependencies
npm install

# Start local development server (http://localhost:3000)
npm run dev

# Type-check the entire TypeScript codebase
npm run lint

# Run all pure DSP unit tests + all 66 Theory Checks (50 course vectors + 16 extras)
npm test

# Build optimized production static bundle into ./dist
npm run build

# Preview production build locally
npm run preview
```

---

## Static Deployment Configs

The built application in `dist/` is a pure static single-page app requiring no runtime secrets or API keys.

- **Vercel (`vercel.json`):** Builds with `npm run build`, publishes `dist/`, rewrites all SPA routes to `/index.html`, caches `/assets/*` as `public, max-age=31536000, immutable`, and sets `X-Content-Type-Options: nosniff` and `Referrer-Policy`.
- **Netlify (`netlify.toml`):** Builds with `npm run build`, publishes `dist/`, includes `/* -> /index.html` (HTTP 200) SPA redirect, asset caching, and security headers.
- **Google Cloud Run / Docker (`Dockerfile.static`):** Multi-stage image (`node:22-alpine` -> `nginx:1.27-alpine`) serving `dist/` on `$PORT` (default `8080`) with gzip compression and SPA fallback:
  ```bash
  docker build -f Dockerfile.static -t eceg3174-commsim .
  docker run --rm -p 8080:8080 eceg3174-commsim
  ```

---

## Architecture

```text
src/
  dsp/                         # Pure TypeScript DSP & theory engine (zero React/DOM imports)
    constants.ts               # Physical constants (c, k_B, T0 = 290 K) & tolerances
    types.ts                   # Shared simulation, spectrum, media, warning, and check types
    math.ts                    # dB/dBm/dBW, stats, Friis cascade, FSPL, antenna, Shannon/Nyquist
    windows.ts                 # Rect, Hann, Hamming, Blackman windows & coherent gain
    fft.ts                     # Radix-2 FFT/IFFT, 1-sided & 2-sided calibrated spectra, peak finder
    filters.ts                 # Windowed-sinc FIR LPF/BPF, ideal FFT filters, RC IIR, echo channel
    transforms.ts              # Fourier series, Hilbert transform, analytic signal, complex envelope
    spectral.ts                # Welch PSD, Wiener-Khinchin autocorrelation, STFT, resampling
    signals.ts                 # Analytical baseband generators & bandwidth estimation
    modulators.ts              # AM, Square-Law, Switching, DSB-SC, SSB (Hilbert/Filter), VSB
    demodulators.ts            # Diode+RC Envelope, Coherent, Squaring Loop, Costas Loop
    channel.ts                 # Attenuation, LTI filters, calibrated AWGN, SNR & link budgets
    audio.ts                   # 16-bit PCM WAV encoder, resampler, full-clip 6-scheme audio chain
    angleModulators.ts         # FM & PM modulators, constant-power, nonlinearity, duality, zero-crossings
    besselBandwidth.ts         # Bessel J_n(beta), J_0 nulls, Carson vs 98% BW, multitone FM/PM
    fmGeneration.ts            # Direct VCO FM, Armstrong indirect FM chain & phase-noise scaling
    angleDemodulators.ts       # Hard Limiter + BPF, Slope/Discriminator, PM chain, Type-2 PLL FM
    superheterodyne.ts         # Superheterodyne AM/FM IF, image rejection, FDM band, Zero-IF SDR
    snrExplorer.ts             # Pre/post/ref SNR & Figure of Merit across AM/DSB/SSB/FM/PM
    fmNoise.ts                 # Zero-crossing jitter, PM flat vs FM f^2 PSD, threshold clicks, +6 dB/doubling
    emphasis.ts                # 75/50 us pre-/de-emphasis filters, noise PSD gain, N10 design calculator
    linkBudget.ts              # Link budget & stage-reorderable Friis cascade (N2, N3, N7, AM Rx)
    receiverChain.ts           # Complete 6-stage AM & FM receiver signal/noise/SNR cascade
    schemeComparison.ts        # Scheme comparison matrix, Choose-a-Scheme helper, Shannon, 6 course presets
    videoRaster.ts             # 96x72 grayscale raster-scan modulation, channel, demod & PSNR metrics
    theoryChecks.ts            # All 66 executable checks (50 official course vectors + 16 extras)
    __tests__/
      theoryChecks.test.ts     # Node test harness (DSP unit suites + 6-scheme audio + 66 Theory Checks)
  state/
    simDefaults.ts             # Default parameters, Reset factory, 12 WARN notes & assumption guards
  components/
    TopBar.tsx                 # 5-tab workspace navigation, Reset, Help modal trigger
    BlockDiagram.tsx           # Interactive 5-stage system chain + frequency-scaling note
    WarnBanner.tsx             # Active runtime warning & assumption guard banner
    InputPanel.tsx             # Source controls, audio/video uploaders (<= 30 s), Analysis settings
    TxPanel.tsx                # Unified linear (AM/DSB/SSB/VSB) & angle (FM/PM) transmitter controls
    RxPanel.tsx                # Linear receiver controls (Envelope, Coherent, Squaring, Costas)
    AngleDemodPanel.tsx        # Angle Rx sidebar & Limiter/Discriminator/PM/PLL lab explorer
    AngleLabDeck.tsx           # Ch 3 deep-dive deck (Bessel, Bandwidth, Generation, Angle Demod)
    BesselBandwidthPanels.tsx  # Bessel spectrum, J_0 carrier nulls, Carson/98% tables, multitone
    FmGenerationPanel.tsx      # Direct VCO vs Armstrong multiplier/mixer & phase noise lab
    ChannelPanel.tsx           # Attenuation, calibrated AWGN, LTI filter & physical readouts
    PlotCanvas.tsx             # High-DPI Canvas 2D waveform, spectrum & sweep renderer with markers
    WaterfallCanvas.tsx        # STFT (Hann) spectrogram with dB colour bar for every scheme
    PhasorPlot.tsx             # Co-rotating carrier-frame phasor & I-Q complex-envelope plot
    VideoReconstructionPanel.tsx # Non-blocking <= 10 fps 96x72 video reconstruction + parallel audio
    TransformsLab.tsx          # Chapter 1 interactive labs (plus components/transforms/*)
    TunerLabTab.tsx            # Superheterodyne (455 kHz / 10.7 MHz), FDM & Zero-IF SDR lab
    NoiseSystemsLabTab.tsx     # Step 3 6-module workbench (SNR, FM Noise, Emphasis, Link, Rx Chain, Compare)
    SnrExplorerPanel.tsx       # S3-01 SNR & Figure of Merit explorer
    FmNoisePanel.tsx           # S3-02 FM noise, threshold sweep, clicks & deviation-doubling lab
    EmphasisPanel.tsx          # S3-03 Pre-/de-emphasis & N10 calculator
    LinkBudgetPanel.tsx        # S3-04 Link budget, Friis cascade & Feed SNR to Channel
    ReceiverChainPanel.tsx     # S3-05 Complete 6-stage AM & FM receiver chain view
    SchemeComparisonPanel.tsx  # S3-07 Comparison matrix, Choose-a-Scheme helper & 6 course presets
    TheoryCheckTab.tsx         # S3-08 Master 50-vector table, separate 16 extras, Export JSON/CSV & Calculators
    CalculatorsPanel.tsx       # Interactive Ch 1-4 course formula calculators
    HelpModal.tsx              # S3-09 Complete student guide & 12-item WARN reference
  App.tsx                      # Main workbench state & passband/audio/video pipeline wiring
```

---

## Simulation Modes & 30 s Media Performance

1. **Passband (Scaled Theory Mode):** Analytical signals run at scaled carrier frequencies (`fc`, default `60 kHz`, `fs >= 8*fc`) preserving exact RF ratios (`fc/W`, `mu`, `D`, `B_T/W`, `F`). Course presets display both real-world RF values and the exact scale factor.
2. **Complex-Baseband Audio Mode (up to 30 s):** Full-clip equivalent low-pass complex-envelope processing across all 6 schemes (AM, DSB-SC, SSB, VSB, FM discriminator/PLL, PM) with Play Original, Play Recovered, Stop, and 16-bit PCM WAV export.
3. **Raster-Scan Video Mode (up to 30 s, S3-06):** 96x72 grayscale frames raster-scanned to 1-D baseband, modulated, passed through channel AWGN/LTI, demodulated, and rebuilt into frames non-blockingly at <= 10 fps (4, 5, 8, or 10 fps; 4 fps covers the full 30.0 s within the 120-frame cap) with progress bar, Cancel button, separate Original/Recovered Play/Pause, and parallel audio processing.

### Measured 30 s Processing Performance (Node.js / Pure DSP Engine)

| Workload | Configuration | Measured Total Time | Per-Frame / Quality |
| --- | --- | --- | --- |
| 30.0 s Audio (AM Envelope) | 44.1 kHz (1,323,000 samples), 18 dB AWGN | 303.4 ms | r = 0.9691 |
| 30.0 s Audio (SSB Coherent) | 44.1 kHz (1,323,000 samples), 18 dB AWGN | 405.8 ms | r = 0.9922 |
| 30.0 s Audio (FM Discriminator) | 44.1 kHz (1,323,000 samples), 18 dB AWGN | 497.6 ms | r = 0.9927 |
| 30.0 s Audio (FM Type-2 PLL) | 44.1 kHz (1,323,000 samples), 18 dB AWGN | 943.8 ms | r = 0.9960 |
| 30.0 s Video (AM Envelope) | 96x72 grayscale, 4 fps (120 frames), 13 dB AWGN | 813.3 ms | 6.78 ms/frame, mean PSNR 18.32 dB |
| 30.0 s Video (FM Discriminator) | 96x72 grayscale, 4 fps (120 frames), 13 dB AWGN | 1717.6 ms | 14.31 ms/frame, mean PSNR 28.84 dB |

---

## Course WARN Reference (All 12 Items)

| Code | Chapter / Topic | Handling in Simulator |
| --- | --- | --- |
| `WARN-VSB-PCT` | Ch 2 (VSB / A14) | Course slide quotes saving 3 MHz out of 9 MHz as "40%"; exact computed value is `3 / 9 = 33.3%`. Simulator always computes from numbers. |
| `WARN-BESSEL-LABEL` | Ch 3 (FM/PM) | Slide 25 mislabels `J_n(beta) ~ (beta/2)^n / n!` as "large beta"; it is the small-beta approximation (`n >= 0`, `J_-n = (-1)^n J_n`). |
| `WARN-SSB-SNR` | Ch 4 (SSB vs DSB) | At equal `P_R` and `N0`, SSB has +3 dB higher pre-detection SNR (`B_T = W` vs `2W`), but identical post-detection SNR (`F = 1` for both). |
| `WARN-KF-UNITS` | Ch 3 & 4 (FM) | Ch 3 states `k_f` in `Hz/V` while some Ch 4 examples (e.g. N11) quote `rad/s/V`. Convert via `k_f(Hz/V) = k_f(rad/s/V) / (2*pi)`. |
| `WARN-N0-SIDED` | Ch 1 & 4 (Noise / N9) | `N0/2` is two-sided PSD over `(-inf, +inf)` and `N0` is one-sided PSD over `[0, +inf)`. In-band noise power is `N0 * B` under either convention. |
| `WARN-N3-DBM` | Ch 4 (Link Budget / N3) | At 5 GHz, `d = 500 m` (`FSPL = 100.40 dB`), `Gt = Gr = 25 dBi`, slide prints `Pt = "2 dB"` where `Pt = 2 dBm` gives `Pr = -48.40 dBm` and `36.60 dB` margin. |
| `WARN-FM-THRESH` | Ch 4 (FM Threshold / N11) | High-SNR FM Figure of Merit formulas hold only above threshold (`SNR_pre > ~10 dB`); below threshold, click noise collapses output SNR and a hard limiter cannot prevent collapse. |
| `WARN-FRIIS-LINEAR` | Ch 4 (Friis Cascade / N6) | Friis formula `F_total = F1 + (F2 - 1)/G1 + ...` requires LINEAR noise factors `F` and linear gains `G`, never dB values plugged directly. |
| `WARN-AM-RX-BW` | Ch 4 (AM Receiver Example) | Noise bandwidth is omitted in the slide; simulator defaults to `10 kHz` (editable, labeled "assumed, not from the slides"). |
| `WARN-CARSON-SMALL-D` | Ch 3 & 4 (Carson / N10) | Carson's rule `B_T = 2(D + 1)W` is approximate for small `D < 1` (e.g. N10 with +7 dB pre-emphasis gain where `D = 0.85`). |
| `WARN-BASEBAND-ENV` | Simulation Modes (Audio / Video) | Complex-envelope baseband envelope detection computes `abs(complex envelope)` minus DC; diode + RC ripple and diagonal clipping are passband-only. |
| `WARN-ASSUMPTIONS` | Runtime Checks | Top warning banner flags aliasing (`fs <= 2*f_max` or `fs < 8*fc`), `fc` not `>> W`, `mu > 1` with envelope detector, RC rule violations, nonzero DC in AM power theory, and filter transition limits. |

---

## Test Coverage Summary (66 / 66 PASS)

Executed via `npm test` (Node.js) and live in the **Theory Check** tab (browser) with **Export JSON** and **Export CSV**:

### Master Course Table — Exactly 50 Official Course Vectors (`50 / 50 PASS`)
- **Group F — Foundations & Transforms (`F1–F11`, 11 vectors):** Fourier series & Gibbs, FT scaling/modulation/Parseval, Rayleigh energy, bandwidth definitions, LTI distortionless/echo/RC group delay, Hilbert & Bedrosian, Gaussian Q-function, Wiener-Khinchin & B_N, Friis cascade, Shannon/Nyquist, and bandpass-to-baseband complex-envelope savings.
- **Group A — Linear Modulation & Demodulation (`A1–A17`, 17 vectors):** AM index/over-modulation, tone & multi-tone AM power/efficiency, square-law & switching modulators, diode + RC envelope detector & RC bounds, DSB-SC suppression & coherent phase/frequency tolerances, SSB Hilbert vs filter & sharpness, SSB phase/gain IRR, VSB symmetry & NTSC saving, superheterodyne frequencies & image rejection, quarter-wave antenna, and 100% AM carrier fraction.
- **Group B — Angle Modulation & Demodulation (`B1–B10`, 10 vectors):** FM/PM indices & Carson bandwidth, NBFM/WBFM & Bessel J_n(beta) power, J_0 carrier nulls, Carson vs 98% bandwidth table, FM vs PM frequency-doubling scaling, multitone FM/PM spectrum, FM broadcast power efficiency, Armstrong indirect FM design, phase-noise `20 log10(n)` scaling, and narrowband FM vs AM sideband phase reversal.
- **Group N — Noise, Link Budget & SNR (`N1–N12`, 12 vectors):** Thermal noise (`N1`), 100/85 MHz FSPL link (`N2`), 5 GHz 500 m link budget (`N3`), cable loss (`N4`), amplifier stage (`N5`), 3-stage Friis cascade (`N6`), HF SSB receiver intelligibility (`N7`), AM/DSB/SSB/FM/PM Figure of Merit (`N8`), 40 kW / 80 dB / `N0/2` SNR budget (`N9`), FM bandwidth design with/without +7 dB pre-emphasis (`N10`), DSB vs FM threshold scenario (`N11`), and PM flat vs FM parabolic output noise PSD (`N12`).

### Extra Simulation & Integration Checks (`16 / 16 PASS`)
- **Group X (`X1–X5`, 5 vectors):** DSB-SC vs SSB AWGN SNR & `F = 1`, Conventional AM `F = mu^2/(2+mu^2)`, AM envelope threshold collapse & `N0/2` vs `N0`, calibrated AWGN variance/BPF/Welch PSD floor, and Squaring/Costas carrier-recovery lock (`X5`).
- **Group Y (`Y1–Y5`, 5 vectors):** FM/PM sensitivity unit conversion & duality, constant power / nonlinearity / zero-crossings, slope discriminator & PM demodulator chain, PLL FM lock & gain scaling, and Limiter + BPF AM stripping & 3f_c rejection.
- **Group Z (`Z1–Z6`, 6 vectors):** FM threshold clicks & +6 dB deviation doubling (`Z1`), 75/50 us pre-/de-emphasis gain (`Z2`), link budget & Friis LNA-first vs mixer-first (`Z3`), complete AM/FM receiver chain consistency (`Z4`), scheme comparison / Shannon / 6 course presets (`Z5`), and 96x72 video raster-scan round trip, monotonic PSNR decay, and AM vs FM at 13 dB `SNR_pre` (`Z6`).

---

## Final Step 1–3 Feature Matrix (`S1-01..S3-09`)

| ID | Step | Feature Scope | Status |
| --- | --- | --- | --- |
| S1-01 | Step 1 | Workspace shell, 5-stage block diagram, Reset, Help modal & assumption warning banner | DONE |
| S1-02 | Step 1 | Analytical generators, Audio upload (<= 30 s) & Video duration validation (<= 30 s) | DONE |
| S1-03 | Step 1 | Pure TypeScript `/src/dsp` library (FFT, FIR/IIR/LTI, Hilbert, Welch PSD, STFT, AWGN) | DONE |
| S1-04 | Step 1 | Transforms Lab (Fourier series/Gibbs, FT pairs, Rayleigh, BWs, LTI, Hilbert, Gaussian, PSD) | DONE |
| S1-05 | Step 1 | AM (conventional, square-law, switching) & DSB-SC modulators with measured vs theory | DONE |
| S1-06 | Step 1 | SSB-SC (Hilbert + phase/gain IRR, ideal filter) & VSB (vestige, symmetry, optional carrier) | DONE |
| S1-07 | Step 1 | Linear demodulators (Diode+RC envelope, Coherent, Squaring Loop, Costas Loop) | DONE |
| S1-08 | Step 1 | Channel (attenuation, calibrated AWGN, LTI filters) & Course Calculators | DONE |
| S1-09 | Step 1 | Live Theory Check suite (Step 1 F/A/N/X checks) | DONE |
| S1-10 | Step 1 | Documentation & static deployment configs (`vercel.json`, `netlify.toml`, `Dockerfile.static`) | DONE |
| S2-01 | Step 2 | FM & PM angle modulators (Hz/V & rad/s/V, constant power, nonlinearity, zero-crossings) | DONE |
| S2-02 | Step 2 | FM/PM duality explorer (integrate+PM = FM, differentiate+FM = PM) | DONE |
| S2-03 | Step 2 | NBFM vs WBFM & Bessel J_n(beta) spectrum with J_0 carrier-null explorer | DONE |
| S2-04 | Step 2 | Carson rule vs 98% power bandwidth table & FM vs PM frequency-doubling sweep | DONE |
| S2-05 | Step 2 | Multitone FM/PM spectrum & FM broadcast power efficiency | DONE |
| S2-06 | Step 2 | Direct VCO FM vs Armstrong indirect FM chain & phase-noise `20 log10(n)` lab | DONE |
| S2-07 | Step 2 | Angle demodulators (Limiter+BPF, Slope/Discriminator, PM chain, Type-2 PLL FM) | DONE |
| S2-08 | Step 2 | Superheterodyne receiver (455 kHz AM / 10.7 MHz FM, image rejection, FDM, Zero-IF SDR) | DONE |
| S2-09 | Step 2 | STFT Waterfall spectrogram (Hann, dB colour bar, time/frequency units) for every scheme | DONE |
| S2-10 | Step 2 | Full-clip complex-baseband audio chain extended to all 6 schemes (AM/DSB/SSB/VSB/FM/PM) | DONE |
| S2-11 | Step 2 | Step 2 Theory Check audit (B1–B10, Y1–Y5) & regression | DONE |
| S3-01 | Step 3 | SNR Explorer (SNR_pre/post/ref, FOM, curves, SSB +3 dB pre / equal post) | DONE |
| S3-02 | Step 3 | FM noise behaviour (ZC jitter, PM flat vs FM f^2 PSD, threshold knee, clicks, limiter warn, +6 dB/doubling) | DONE |
| S3-03 | Step 3 | Pre-/de-emphasis (75/50 us, bypass, noise PSD & SNR gain, N10 design calculator) | DONE |
| S3-04 | Step 3 | Link budget & Friis NF workbench (N2, N3, N7, AM Rx, reorder, Feed SNR to Channel) | DONE |
| S3-05 | Step 3 | Complete AM & FM 6-stage receiver chain view (signal, noise, SNR per stage) | DONE |
| S3-06 | Step 3 | Video raster-scan reconstruction (96x72 grayscale, <= 10 fps non-blocking, progress/cancel, separate play/pause, parallel audio, Z6) | DONE |
| S3-07 | Step 3 | Scheme comparison matrix, Choose-a-Scheme helper, Shannon readout & 6 course presets | DONE |
| S3-08 | Step 3 | Master 50-vector Course Theory Check table, separate 16-check Extras section & JSON/CSV export | DONE |
| S3-09 | Step 3 | Complete Help panel & 12 WARN notes, polish, 30 s audio/video perf check, deployment configs & README | DONE |
