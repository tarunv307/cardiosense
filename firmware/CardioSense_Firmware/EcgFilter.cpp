#include "EcgFilter.h"
#include <math.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

EcgFilter::EcgFilter(float sampleRateHz) : fs_(sampleRateHz > 20.0f ? sampleRateHz : 250.0f) {
  designHighPass(0.5f);
  designNotch(50.0f, 15.0f);
  designLowPass(40.0f);
  reset();
}

void EcgFilter::reset() {
  hpf_.reset();
  notch_.reset();
  lpf_.reset();
  baselineEstimate_ = 0.0f;
  noiseEstimate_ = 0.0f;
}

void EcgFilter::designHighPass(float cutoffHz) {
  const float w0 = 2.0f * (float)M_PI * (cutoffHz / fs_);
  const float cosW0 = cosf(w0);
  const float sinW0 = sinf(w0);
  const float alpha = sinW0 / sqrtf(2.0f);
  const float a0 = 1.0f + alpha;

  hpf_.b0 = ((1.0f + cosW0) * 0.5f) / a0;
  hpf_.b1 = (-(1.0f + cosW0)) / a0;
  hpf_.b2 = ((1.0f + cosW0) * 0.5f) / a0;
  hpf_.a1 = (-2.0f * cosW0) / a0;
  hpf_.a2 = (1.0f - alpha) / a0;
}

void EcgFilter::designLowPass(float cutoffHz) {
  const float safeCutoff = cutoffHz < (0.45f * fs_) ? cutoffHz : (0.45f * fs_);
  const float w0 = 2.0f * (float)M_PI * (safeCutoff / fs_);
  const float cosW0 = cosf(w0);
  const float sinW0 = sinf(w0);
  const float alpha = sinW0 / sqrtf(2.0f);
  const float a0 = 1.0f + alpha;

  lpf_.b0 = ((1.0f - cosW0) * 0.5f) / a0;
  lpf_.b1 = (1.0f - cosW0) / a0;
  lpf_.b2 = ((1.0f - cosW0) * 0.5f) / a0;
  lpf_.a1 = (-2.0f * cosW0) / a0;
  lpf_.a2 = (1.0f - alpha) / a0;
}

void EcgFilter::designNotch(float centerHz, float qFactor) {
  if (centerHz >= 0.48f * fs_) {
    notch_.b0 = 1.0f;
    notch_.b1 = 0.0f;
    notch_.b2 = 0.0f;
    notch_.a1 = 0.0f;
    notch_.a2 = 0.0f;
    return;
  }
  const float w0 = 2.0f * (float)M_PI * (centerHz / fs_);
  const float cosW0 = cosf(w0);
  const float sinW0 = sinf(w0);
  const float alpha = sinW0 / (2.0f * qFactor);
  const float a0 = 1.0f + alpha;

  notch_.b0 = 1.0f / a0;
  notch_.b1 = (-2.0f * cosW0) / a0;
  notch_.b2 = 1.0f / a0;
  notch_.a1 = (-2.0f * cosW0) / a0;
  notch_.a2 = (1.0f - alpha) / a0;
}

float EcgFilter::process(float rawPhysMv) {
  // Exponential tracker for baseline drift magnitude in physiological mV
  baselineEstimate_ = 0.995f * baselineEstimate_ + 0.005f * rawPhysMv;

  const float hp = hpf_.step(rawPhysMv);
  const float notched = notch_.step(hp);
  const float clean = lpf_.step(notched);

  // Track residual high-frequency noise energy removed by LPF (physiological mV)
  const float hfDiff = fabsf(notched - clean);
  noiseEstimate_ = 0.96f * noiseEstimate_ + 0.04f * hfDiff;
  return clean;
}
