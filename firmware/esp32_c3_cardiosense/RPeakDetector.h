#ifndef CARDIOSENSE_R_PEAK_DETECTOR_H
#define CARDIOSENSE_R_PEAK_DETECTOR_H

#include <stdint.h>

/**
 * RPeakDetector — Streaming Pan-Tompkins QRS Detector for ESP32-C3 (250 Hz).
 * Computes derivative -> squaring -> 150 ms moving-window integration,
 * adaptive dual-thresholding, and 200 ms refractory period gating.
 */
class RPeakDetector {
public:
  explicit RPeakDetector(float sampleRateHz = 250.0f);

  void reset();

  /**
   * Processes one filtered ECG sample (mV) at timestampMs.
   * Returns true on the exact sample where a physiological R-peak is confirmed,
   * and writes the R-R interval in milliseconds (0 if first peak).
   */
  bool processSample(float filteredMv, uint32_t timestampMs, uint32_t& outRrIntervalMs);

private:
  static constexpr int DERIV_BUF_LEN = 5;
  static constexpr int MWI_WINDOW_MAX = 48;

  float fs_;
  int mwiLen_;
  uint32_t sampleIndex_ = 0;

  float derivRing_[DERIV_BUF_LEN] = {0.0f};
  int derivPos_ = 0;

  float mwiRing_[MWI_WINDOW_MAX] = {0.0f};
  int mwiPos_ = 0;
  float mwiSum_ = 0.0f;

  // Adaptive threshold tracking
  float peakLevel_ = 0.02f;
  float noiseLevel_ = 0.002f;
  bool inQrs_ = false;
  float qrsMaxMwi_ = 0.0f;
  uint32_t qrsPeakTimeMs_ = 0;
  uint32_t lastPeakTimeMs_ = 0;
  uint32_t refractoryMs_ = 210;
};

#endif  // CARDIOSENSE_R_PEAK_DETECTOR_H
