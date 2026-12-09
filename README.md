# ECEG-3174 Communication Systems Simulator

Interactive browser-based communication systems laboratory for **ECEG-3174: Introduction to Communication Systems** (Addis Ababa University, School of Electrical and Computer Engineering). Every simulation, measurement, and automated verification check runs locally in the browser and in Node.js with zero external backend dependencies.

All frequencies are expressed in **Hz** (never angular rad/s in UI or APIs) and all powers assume a normalized **1 ohm** load.

---

## Scope (Step 1: Chapters 1–4 Linear Modulation, Transforms & Noise)

- **Workspace & Signal Chain (`S1-01`):** Interactive 5-block signal chain diagram (`Source -> Tx -> Channel -> Rx -> Displays`), global Reset, Student Help modal, runtime assumption guard banner, and 3 workspace tabs (`Modulation Lab`, `Transforms Lab`, `Theory Check`).
- **Inputs (`S1-02`):** Analytical generators (Sine, Triangle, Pulse train, Square wave, Two-tone) with Auto/Manual analysis settings; uploaded Audio files (first 30 s, Web Audio decode, full-clip complex-envelope modulation/channel/demodulation, original/recovered playback, and 16-bit PCM WAV export); uploaded Video files (strict <= 30.0 s duration validation and original preview playback; frame rasterization and reconstruction are scheduled for **Step 3 (`S3-06`)**).
- **Pure TypeScript DSP Library (`S1-03`):** Radix-2 FFT/IFFT, windowing, FIR LPF/BPF, ideal zero-phase FFT filters, causal 1st-order RC IIR filter, two-path echo channel, Hilbert transform, analytic signal, complex envelope, Welch PSD, Wiener-Khinchin autocorrelation, STFT, resampling, and calibrated AWGN.
- **Transforms Lab (`S1-04`):** Interactive Fourier series & Gibbs phenomenon, Fourier transform pairs & properties, Rayleigh energy theorem, bandwidth definitions (3 dB, null-to-null, 99% power, noise-equivalent B_N), LTI magnitude/phase/group-delay/phase-delay, Hilbert & complex envelope, Gaussian PDF/Q-function histogram, and Wiener-Khinchin PSD.
- **Linear Modulators (`S1-05`, `S1-06`):** Conventional AM (DSB-LC via index mu or sensitivity ka, over-modulation indicator), Square-Law AM (+ BPF with pre-BPF spectrum), Switching AM (+ BPF), DSB-SC (with optional carrier leakage), SSB-SC (Hilbert USB/LSB with phase/gain error controls and ideal filter method), and VSB (raised-cosine/linear vestige, complementary symmetry check, optional carrier).
- **Demodulators (`S1-07`):** Diode + RC envelope detector (RC bounds `10/fc` and diagonal clipping), Coherent synchronous product detector (LO phase error and frequency offset), Squaring loop (`2*fc` BPF, `/2`, 180 deg ambiguity), and Costas I-Q loop with phase-lock trajectory.
- **Channel, AWGN & Course Calculators (`S1-08`):** Attenuation (dB), calibrated AWGN (`SNR_pre` or `N0` mode, Rx pre-detection BPF, reproducible seed), optional LTI channel filters (RC LPF, two-path echo, BPF), SNR / Figure of Merit F measured vs theory readouts, plus interactive calculators for Thermal Noise, FSPL/Link Budget, Friis Cascade, Quarter-Wave Antenna, Cable Loss, Amplifier Stage, Coherent LO tolerances, Superheterodyne, and Shannon/Nyquist.
- **Live Theory Check Suite (`S1-09`):** Runs all **41** Step 1 verification checks directly in-browser (`Group F`, `Group A`, `Group N`, `Group X`) with expected, measured, difference, tolerance, and PASS/FAIL status.
- **Documentation & Static Deployment (`S1-10`):** This README plus zero-backend static hosting configs for Vercel, Netlify, and Google Cloud Run (Nginx).

*(Out of Step 1 scope: FM/PM angle modulation is Step 2; analog TV video frame rasterization/reconstruction `S3-06` and FM/AM noise comparison vectors `N10-N12` are Step 3.)*

---

## Commands (Install, Run, Build, Lint, Test)

Prerequisites: **Node.js 20+** and **npm**.

```bash
# Install dependencies
npm install

# Start local development server (http://localhost:3000)
npm run dev

# Type-check the entire TypeScript codebase
npm run lint

# Run all pure DSP unit tests + all 41 Theory Check vectors in Node.js
npm test

# Build optimized production static bundle into ./dist
npm run build

# Preview production build locally
npm run preview
```

---

## Static Deployment

The built application in `dist/` is a pure static single-page app (no server-side secrets or runtime API keys required).

- **Vercel (`vercel.json`):** Connect the repository or run `vercel --prod`. Builds with `npm run build`, publishes `dist/`, rewrites SPA paths to `/index.html`, and applies immutable caching to `/assets/*`.
- **Netlify (`netlify.toml`):** Connect the repository or run `netlify deploy --prod`. Builds with `npm run build`, publishes `dist/`, includes `/* -> /index.html` (200) SPA redirect, asset caching, and security headers.
- **Google Cloud Run (`Dockerfile.static`):** Multi-stage build (`node:22-alpine` -> `nginx:1.27-alpine`) that serves `dist/` on `$PORT` (default `8080`) with gzip and SPA fallback:
  ```bash
  docker build -f Dockerfile.static -t eceg3174-commsim .
  docker run --rm -p 8080:8080 eceg3174-commsim
  ```

---

## Architecture

```text
src/
  dsp/                         # Pure TypeScript DSP & theory engine (zero React/DOM imports)
    constants.ts               # Physical constants (c, k_B, T0 = 290 K)
    types.ts                   # Shared simulation, spectrum, warning, and check types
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
    audio.ts                   # 16-bit PCM WAV encoder, resampler, full-clip baseband audio chain
    theoryChecks.ts            # 41 automated course & simulation checks (F/A/N/X)
    __tests__/
      theoryChecks.test.ts     # Node test runner executing DSP unit tests + all 41 Theory Checks
  state/
    simDefaults.ts             # Default parameters, Reset factory, WARN registry & assumption guards
  components/
    TopBar.tsx                 # Header navigation, Reset, Help modal trigger
    BlockDiagram.tsx           # Interactive 5-stage system chain + frequency-scaling note
    WarnBanner.tsx             # Active runtime warning & assumption guard banner
    InputPanel.tsx             # Source controls, audio/video uploaders, collapsible Analysis settings
    TxPanel.tsx                # Transmitter modulator selector, parameters & course presets
    RxPanel.tsx                # Receiver demodulator selector, RC/LO/loop controls & presets
    ChannelPanel.tsx           # Attenuation, calibrated AWGN, LTI filter & physical readouts
    PlotCanvas.tsx             # High-DPI Canvas 2D waveform & spectrum renderer with markers
    PhasorPlot.tsx             # Co-rotating carrier-frame phasor & I-Q complex-envelope plot
    TransformsLab.tsx          # Chapter 1 interactive labs (plus components/transforms/*)
    TheoryCheckTab.tsx         # Live in-browser Theory Check runner & Course Calculators switch
    CalculatorsPanel.tsx       # Interactive Ch 1-4 course formula calculators
    HelpModal.tsx              # Student guide, control units, scaling note & WARN table
  App.tsx                      # Main workbench state & passband/baseband pipeline wiring
```

### Simulation Modes
- **Passband (Scaled Theory Mode):** Used for analytical signals. Runs at reduced carrier frequencies (`fc`, default `60 kHz` with `fs >= 8*fc`) so time waveforms, envelope ripple, carrier-recovery loops, and passband spectra match real RF ratios (`fc/W`, `mu`, `BT/W`, `F`) while staying interactive. Enter an optional *Real-world fc equivalent* to display the scale factor directly.
- **Baseband (Media Mode):** Used for uploaded audio files (up to 30 s). Runs equivalent low-pass complex-envelope modulation, channel, and demodulation (justified by `F11`: Wi-Fi 20 MHz at 2.412 GHz requires `> 4.844 GS/s` passband vs `20 MS/s` complex baseband).

---

## Course WARN Reference

| Code | Chapter / Topic | Simulator Handling |
| :--- | :--- | :--- |
| `WARN-VSB-PCT` | Ch 2 (VSB / A14) | Course slide quotes saving 3 MHz out of 9 MHz as "40%"; exact computed value is `3 / 9 = 33.3%`. Simulator always computes from numbers. |
| `WARN-BESSEL-LABEL` | Ch 3 (FM/PM) | Slide 25 mislabels `J_n(beta) ~ (beta/2)^n / n!` as "large beta"; it is the small-beta approximation (`n >= 0`, `J_-n = (-1)^n J_n`). |
| `WARN-SSB-SNR` | Ch 4 (SSB vs DSB) | At equal `P_R` and `N0`, SSB has +3 dB higher pre-detection SNR (`B_T = W` vs `2W`), but identical post-detection SNR (`F = 1` for both). |
| `WARN-KF-UNITS` | Ch 3 & 4 (FM) | Ch 3 states `k_f` in `Hz/V` while some Ch 4 examples quote `rad/s/V`. Convert via `k_f(Hz/V) = k_f(rad/s/V) / (2*pi)`. |
| `WARN-N0-SIDED` | Ch 1 & 4 (Noise / N9) | `N0/2` is two-sided PSD over `(-inf, +inf)` and `N0` is one-sided PSD over `[0, +inf)`. In-band noise power is `N0 * B` under either convention. |
| `WARN-N3-DBM` | Ch 4 (Link Budget / N3) | At 5 GHz, `d = 500 m` (`FSPL = 100.40 dB`), `Gt = Gr = 25 dBi`, slide prints `Pt = "2 dB"` where `Pt = 2 dBm` gives `Pr = -48.40 dBm` and `36.60 dB` margin. |
| `WARN-FM-THRESH` | Ch 4 (FM Threshold) | High-SNR FM Figure of Merit formulas hold only above threshold (`SNR_pre > ~10 dB`); below threshold, click noise collapses output SNR. |
| `WARN-BASEBAND-ENV` | Simulation Modes (Audio) | Complex-envelope baseband audio envelope detection computes `abs(complex envelope)` minus DC; diode + RC ripple and diagonal clipping are passband-only. |
| `WARN-ASSUMPTIONS` | Runtime Checks | Top warning banner flags aliasing (`fs <= 2*f_max` or `fs < 8*fc`), `fc` not `>> W`, `mu > 1` with envelope detector, RC rule violations, nonzero DC in AM power theory, and filter transition limits. |

---

## Test Coverage Summary

Executed via `npm test` (Node.js) and live in the **Theory Check** tab (browser):

- **DSP Library Unit Suites (2 suites):** FIR LPF/BPF, ideal FFT filters, causal RC IIR, echo channel & distortionless check; complex-envelope reconstruction, Welch PSD, Wiener-Khinchin, STFT, resampling, and aliasing.
- **Group F — Foundations & Transforms (11 checks, `F1–F11`):** Fourier series & Gibbs, FT scaling/modulation/Parseval, Rayleigh energy, bandwidth definitions, LTI distortionless/echo/RC group delay, Hilbert & Bedrosian, Gaussian Q-function, Wiener-Khinchin & B_N, Friis cascade, Shannon/Nyquist, and bandpass-to-baseband complex-envelope savings.
- **Group A — Linear Modulation & Demodulation (18 checks, `A1–A17` + `A10b`):** AM index/over-modulation, tone & multi-tone AM power/efficiency, square-law & switching modulators, diode + RC envelope detector & RC bounds, DSB-SC suppression & coherent phase/frequency tolerances (`A9`, `A10`), carrier-recovery loop lock (`A10b`), SSB Hilbert vs filter & sharpness (`A11`, `A12`), SSB phase/gain IRR (`A13`), VSB symmetry & NTSC saving (`A14`), superheterodyne frequencies (`A15`), quarter-wave antenna (`A16`), and 100% AM carrier fraction (`A17`).
- **Group N — Noise, Link Budget & Channel SNR (8 checks, `N1–N7`, `N9`):** Thermal noise (`N1`), FSPL & 10 kW link at 100/85 MHz (`N2`), 5 GHz 500 m link budget (`N3`), cable loss (`N4`), amplifier stage (`N5`), 3-stage Friis cascade (`N6`), HF SSB receiver intelligibility (`N7`), and 40 kW / 80 dB / `N0/2` channel SNR budget (`N9`). *(Vectors `N10–N12` are reserved for Step 3.)*
- **Group X — Extra End-to-End AWGN Simulations (4 checks, `X1–X4`):** DSB-SC vs SSB AWGN SNR & `F = 1` within 0.20 dB (`X1`), Conventional AM `F = mu^2/(2+mu^2)` (`X2`), AM envelope threshold collapse & `N0/2` vs `N0` (`X3`), and calibrated AWGN variance / BPF power / Welch PSD floor (`X4`).
- **Total:** **41/41 PASS** (37 course vectors + 4 extra simulation checks).
