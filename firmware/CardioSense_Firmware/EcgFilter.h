#ifndef CARDIOSENSE_ECG_FILTER_H
#define CARDIOSENSE_ECG_FILTER_H

/**
 * EcgFilter — Real-Time Fixed-Memory ECG Signal Conditioning for ESP32-C3.
 * Input / Output units: physiological millivolts (physMv, centered near 0.0 mV,
 * typically -1.5 to +2.0 mV after dividing AD8232 ADC millivolts by analog gain).
 * Stages:
 *   1. DC offset / baseline wander removal (2nd-order Butterworth HPF @ 0.5 Hz)
 *   2. Powerline 50 Hz notch suppression (biquad IIR, Q = 15)
 *   3. High-frequency EMG / switching noise attenuation (2nd-order Butterworth LPF @ 40 Hz)
 */
class EcgFilter {
public:
  explicit EcgFilter(float sampleRateHz = 250.0f);

  void reset();
  float process(float rawPhysMv);

  float lastBaselinePhysMv() const { return baselineEstimate_; }
  float lastNoiseEstimatePhysMv() const { return noiseEstimate_; }

private:
  struct Biquad {
    float b0 = 1.0f, b1 = 0.0f, b2 = 0.0f;
    float a1 = 0.0f, a2 = 0.0f;
    float z1 = 0.0f, z2 = 0.0f;

    void reset() {
      z1 = 0.0f;
      z2 = 0.0f;
    }

    float step(float x) {
      float y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      return y;
    }
  };

  void designHighPass(float cutoffHz);
  void designLowPass(float cutoffHz);
  void designNotch(float centerHz, float qFactor);

  float fs_;
  Biquad hpf_;
  Biquad notch_;
  Biquad lpf_;
  float baselineEstimate_ = 0.0f;
  float noiseEstimate_ = 0.0f;
};

#endif  // CARDIOSENSE_ECG_FILTER_H
