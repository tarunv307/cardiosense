#ifndef CARDIOSENSE_HEART_RATE_CALCULATOR_H
#define CARDIOSENSE_HEART_RATE_CALCULATOR_H

#include <stdint.h>

/**
 * HeartRateCalculator — Real-Time ECG BPM & Signal Quality Verifier.
 * All ECG signal inputs are in physiological millivolts (physMv, QRS ~ 0.5–2.0 mV).
 * Never fabricates resting BPM when electrodes detach or noise is excessive.
 */
enum class EcgSignalQuality : uint8_t {
  ACQUIRING = 0,
  GOOD = 1,
  POOR_MOTION_NOISE = 2,
  LEAD_OFF = 3
};

class HeartRateCalculator {
public:
  HeartRateCalculator() { reset(); }

  void reset();
  void recordSample(float filteredMv, float noiseEstimateMv, bool leadOff, uint32_t timestampMs);
  void recordBeat(uint32_t rrIntervalMs, uint32_t timestampMs);

  bool hasValidBpm() const;
  float getBpm() const;
  uint32_t getLastRrMs() const { return lastRrMs_; }
  EcgSignalQuality getQuality() const { return quality_; }
  const char* getQualityReason() const;

private:
  static constexpr int RR_WINDOW = 8;

  uint32_t rrHistory_[RR_WINDOW] = {0};
  int rrCount_ = 0;
  int rrPos_ = 0;
  uint32_t lastRrMs_ = 0;
  uint32_t lastBeatTimestampMs_ = 0;

  float peakEnvelopeMv_ = 0.0f;
  float noiseAvgMv_ = 0.0f;
  uint32_t leadOffCount_ = 0;
  uint32_t sampleCount_ = 0;

  EcgSignalQuality quality_ = EcgSignalQuality::ACQUIRING;
};

#endif  // CARDIOSENSE_HEART_RATE_CALCULATOR_H
