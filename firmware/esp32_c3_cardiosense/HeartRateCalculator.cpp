#include "HeartRateCalculator.h"
#include <math.h>

void HeartRateCalculator::reset() {
  for (int i = 0; i < RR_WINDOW; ++i) rrHistory_[i] = 0;
  rrCount_ = 0;
  rrPos_ = 0;
  lastRrMs_ = 0;
  lastBeatTimestampMs_ = 0;
  peakEnvelopeMv_ = 0.0f;
  noiseAvgMv_ = 0.0f;
  leadOffCount_ = 0;
  sampleCount_ = 0;
  quality_ = EcgSignalQuality::ACQUIRING;
}

void HeartRateCalculator::recordSample(float filteredMv, float noiseEstimateMv, bool leadOff, uint32_t timestampMs) {
  sampleCount_++;
  if (leadOff) {
    leadOffCount_++;
    quality_ = EcgSignalQuality::LEAD_OFF;
    return;
  }

  const float absVal = fabsf(filteredMv);
  peakEnvelopeMv_ = 0.99f * peakEnvelopeMv_ + 0.01f * absVal;
  noiseAvgMv_ = noiseEstimateMv;

  // Invalidate stale BPM if no valid beat arrived within 3.5 seconds
  if (lastBeatTimestampMs_ > 0 && (timestampMs - lastBeatTimestampMs_) > 3500) {
    rrCount_ = 0;
    lastRrMs_ = 0;
    quality_ = EcgSignalQuality::ACQUIRING;
    return;
  }

  // Excessive motion / EMG noise verification
  if (sampleCount_ > 250 && noiseAvgMv_ > 0.25f && noiseAvgMv_ > (0.65f * peakEnvelopeMv_)) {
    quality_ = EcgSignalQuality::POOR_MOTION_NOISE;
  } else if (rrCount_ >= 2 && peakEnvelopeMv_ < 0.02f) {
    quality_ = EcgSignalQuality::POOR_MOTION_NOISE;
  } else if (rrCount_ >= 2) {
    quality_ = EcgSignalQuality::GOOD;
  } else {
    quality_ = EcgSignalQuality::ACQUIRING;
  }
}

void HeartRateCalculator::recordBeat(uint32_t rrIntervalMs, uint32_t timestampMs) {
  if (rrIntervalMs < 250 || rrIntervalMs > 2200) {
    return;
  }
  lastRrMs_ = rrIntervalMs;
  lastBeatTimestampMs_ = timestampMs;
  rrHistory_[rrPos_] = rrIntervalMs;
  rrPos_ = (rrPos_ + 1) % RR_WINDOW;
  if (rrCount_ < RR_WINDOW) {
    rrCount_++;
  }
  if (quality_ != EcgSignalQuality::LEAD_OFF && quality_ != EcgSignalQuality::POOR_MOTION_NOISE) {
    quality_ = (rrCount_ >= 2) ? EcgSignalQuality::GOOD : EcgSignalQuality::ACQUIRING;
  }
}

bool HeartRateCalculator::hasValidBpm() const {
  return quality_ == EcgSignalQuality::GOOD && rrCount_ >= 2;
}

float HeartRateCalculator::getBpm() const {
  if (!hasValidBpm()) {
    return 0.0f;
  }
  uint32_t sum = 0;
  for (int i = 0; i < rrCount_; ++i) {
    sum += rrHistory_[i];
  }
  if (sum == 0) return 0.0f;
  const float meanRrMs = (float)sum / (float)rrCount_;
  return 60000.0f / meanRrMs;
}

const char* HeartRateCalculator::getQualityReason() const {
  switch (quality_) {
    case EcgSignalQuality::GOOD:
      return "Clean ECG Signal";
    case EcgSignalQuality::LEAD_OFF:
      return "Electrode Disconnected (LO+/LO-)";
    case EcgSignalQuality::POOR_MOTION_NOISE:
      return "Excessive Motion / High-Frequency Noise — Repeat Measurement";
    case EcgSignalQuality::ACQUIRING:
    default:
      return "Acquiring QRS Baseline";
  }
}
