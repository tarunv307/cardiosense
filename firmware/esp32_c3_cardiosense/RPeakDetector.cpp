#include "RPeakDetector.h"

RPeakDetector::RPeakDetector(float sampleRateHz) : fs_(sampleRateHz > 20.0f ? sampleRateHz : 250.0f) {
  int win = (int)(0.150f * fs_);
  if (win < 4) win = 4;
  if (win > MWI_WINDOW_MAX) win = MWI_WINDOW_MAX;
  mwiLen_ = win;
  reset();
}

void RPeakDetector::reset() {
  sampleIndex_ = 0;
  derivPos_ = 0;
  mwiPos_ = 0;
  mwiSum_ = 0.0f;
  for (int i = 0; i < DERIV_BUF_LEN; ++i) derivRing_[i] = 0.0f;
  for (int i = 0; i < MWI_WINDOW_MAX; ++i) mwiRing_[i] = 0.0f;
  peakLevel_ = 0.02f;
  noiseLevel_ = 0.002f;
  inQrs_ = false;
  qrsMaxMwi_ = 0.0f;
  qrsPeakTimeMs_ = 0;
  lastPeakTimeMs_ = 0;
}

bool RPeakDetector::processSample(float filteredMv, uint32_t timestampMs, uint32_t& outRrIntervalMs) {
  outRrIntervalMs = 0;
  sampleIndex_++;

  // Store sample in 5-point derivative ring buffer
  derivRing_[derivPos_] = filteredMv;
  auto atLag = [&](int lag) -> float {
    int idx = (derivPos_ - lag + DERIV_BUF_LEN) % DERIV_BUF_LEN;
    return derivRing_[idx];
  };
  const float x0 = atLag(0);
  const float x1 = atLag(1);
  const float x3 = atLag(3);
  const float x4 = atLag(4);
  derivPos_ = (derivPos_ + 1) % DERIV_BUF_LEN;

  if (sampleIndex_ < 6) {
    return false;
  }

  // 5-point derivative: (2x[n] + x[n-1] - x[n-3] - 2x[n-4]) / 8
  const float deriv = (2.0f * x0 + x1 - x3 - 2.0f * x4) * 0.125f;
  const float squared = deriv * deriv;

  // Moving-window integration
  mwiSum_ -= mwiRing_[mwiPos_];
  mwiRing_[mwiPos_] = squared;
  mwiSum_ += squared;
  mwiPos_ = (mwiPos_ + 1) % mwiLen_;
  const float mwi = mwiSum_ / (float)mwiLen_;

  // Adaptive Pan-Tompkins threshold
  const float threshold = noiseLevel_ + 0.28f * (peakLevel_ - noiseLevel_);
  const bool pastRefractory = (lastPeakTimeMs_ == 0) || ((timestampMs - lastPeakTimeMs_) >= refractoryMs_);

  if (mwi > threshold && pastRefractory) {
    if (!inQrs_) {
      inQrs_ = true;
      qrsMaxMwi_ = mwi;
      qrsPeakTimeMs_ = timestampMs;
    } else if (mwi > qrsMaxMwi_) {
      qrsMaxMwi_ = mwi;
      qrsPeakTimeMs_ = timestampMs;
    }
    return false;
  }

  if (inQrs_) {
    inQrs_ = false;
    peakLevel_ = 0.875f * peakLevel_ + 0.125f * qrsMaxMwi_;

    if (lastPeakTimeMs_ > 0) {
      const uint32_t rr = qrsPeakTimeMs_ - lastPeakTimeMs_;
      if (rr >= 250 && rr <= 2200) {
        outRrIntervalMs = rr;
        lastPeakTimeMs_ = qrsPeakTimeMs_;
        return true;
      }
      if (rr > 2200) {
        // Re-anchor after long pause/lead-off without reporting bogus RR
        lastPeakTimeMs_ = qrsPeakTimeMs_;
      }
      return false;
    } else {
      lastPeakTimeMs_ = qrsPeakTimeMs_;
      return false;
    }
  } else {
    noiseLevel_ = 0.96f * noiseLevel_ + 0.04f * mwi;
  }

  return false;
}
