# Supplemental UI parity report

## Scope

- Populated plugin market: 4 synthetic plugin cards, including installed state, ratings, screenshots, and a missing-screenshot placeholder.
- ErrorBoundary: render-time exception fixture caught by the application-level boundary.
- Both daylight and midnight skins.

## Method

- Baselines were captured from the original `817c210` implementation in the same Electron/CDP environment.
- Current screenshots were captured after the same fixture was applied.
- Fixtures were temporary source patches and were fully restored after capture; no fixture data remains in production source.
- Screenshots are RGBA. Diff composites both images over the same opaque background (daylight white, midnight #121212) before comparing, so transparent Electron pixels are not misread as black.
- Changed pixel threshold: any RGB channel delta > 8. Average ΔE is the mean absolute RGB delta.

## Results

| State | Skin | Changed pixels | Average ΔE |
|---|---|---:|---:|
| Populated market | Daylight | **0.258%** | 0.09 |
| Populated market | Midnight | **0.285%** | 0.06 |
| ErrorBoundary | Daylight | **0.000%** | 0.00 |
| ErrorBoundary | Midnight | **0.000%** | 0.00 |

All four supplemental combinations are below the 0.3% target.

## Fixes made

- Market cards now use the measured 12px padding, opaque per-skin card background, and a non-layout-affecting inset token border.
- Market titles use CanvasText black/white; version and installed badges preserve the original 0.156px tracking.
- Market controls use a token-driven native button bridge to match original button rasterization and flex-start label alignment.
- Native input/textarea placeholders now use the disabled text token instead of browser-default gray.

## Verification

- `omb-react-smoke`: 134/134
- Real Electron `omb-accept`: 12/12
- `npm run verify`: rc=0
- `astryx doctor --built web/app`: 0 warnings / 0 failures

## Evidence

- Baselines: `docs/ui-baseline/market-populated-{daylight,midnight}.png`, `docs/ui-baseline/error-boundary-{daylight,midnight}.png`
- Current: `docs/ui-parity/market-populated-{daylight,midnight}.png`, `docs/ui-parity/error-boundary-{daylight,midnight}.png`
