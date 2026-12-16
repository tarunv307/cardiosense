export type SignalQualityStatus = 'GOOD' | 'NEEDS REVIEW' | 'INSUFFICIENT';

export type RhythmCategory =
  | 'NORMAL_SINUS_RHYTHM'
  | 'ATRIAL_FIBRIL'
  | 'SINUS_BRADYCARDIA'
  | 'SINUS_TACHYCARDIA'
  | 'VENTRICULAR_ECTOPY'
  | 'INSUFFICIENT_QUALITY';

export type ReviewStatus = 'NEW' | 'NEEDS_REVIEW' | 'REVIEWED' | 'DISMISSED';

export type AlertSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface QualityMetrics {
  overall_sqi: number;
  status: SignalQualityStatus;
  snr_db: number;
  baseline_wander_ratio: number;
  high_freq_noise_ratio: number;
  flatline_percentage: number;
  missing_samples_count: number;
  explanation: string;
  is_reliable_for_ai: boolean;
}

export interface RPeak {
  sample_index: number;
  timestamp_sec: number;
  amplitude_mv: number;
  rr_interval_ms: number | null;
  is_ectopic: boolean;
}

export interface BeatSegmentation {
  total_beats: number;
  mean_hr_bpm: number;
  min_hr_bpm: number;
  max_hr_bpm: number;
  hrv_sdnn_ms: number;
  hrv_rmssd_ms: number;
  hrv_pnn50_percent: number;
  r_peaks: RPeak[];
}

export interface FeatureSet {
  mean_rr_ms: number;
  median_rr_ms: number;
  sdnn_ms: number;
  rmssd_ms: number;
  pnn50_percent: number;
  rr_cv_percent: number;
  qrs_width_mean_ms: number;
  r_peak_amplitude_mean_mv: number;
  spectral_entropy: number;
  lf_hf_ratio: number | null;
  top_contributing_features: Record<string, number>;
}

export interface RhythmPrediction {
  category: RhythmCategory;
  display_name: string;
  confidence: number;
  uncertainty_score: number;
  is_uncertain: boolean;
  model_version: string;
  probabilities: Record<string, number>;
  clinical_evidence: string[];
  safety_disclaimer: string;
}

export type PipelineStageStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'WITHHELD';

export interface PipelineStatus {
  data_ingestion: PipelineStageStatus;
  signal_validation: PipelineStageStatus;
  quality_assessment: PipelineStageStatus;
  preprocessing: PipelineStageStatus;
  beat_detection: PipelineStageStatus;
  feature_extraction: PipelineStageStatus;
  ai_screening: PipelineStageStatus;
  messages: string[];
}

export interface RhythmEvent {
  event_id: string;
  recording_id: string;
  timestamp_sec: number;
  duration_sec: number;
  category: RhythmCategory;
  severity: AlertSeverity;
  confidence: number;
  quality_status: SignalQualityStatus;
  review_status: ReviewStatus;
  reviewer_notes?: string;
  snippet_start_idx: number;
  snippet_end_idx: number;
  evidence_summary: string;
}

export interface RecordingMetadata {
  id: string;
  name: string;
  description?: string;
  created_at: string;
  sampling_rate_hz: number;
  duration_seconds: number;
  total_samples: number;
  source: 'LIVE_BLE' | 'LIVE_WIFI' | 'FIREBASE_CLOUD' | 'USER_UPLOAD' | 'SAMPLE_DATASET';
  quality_status: SignalQualityStatus;
  screening_category?: RhythmCategory;
  mean_heart_rate?: number | null;
  is_demo: boolean;
  device_id?: string | null;
}

export interface CompleteAnalysisResult {
  recording_id: string;
  metadata: RecordingMetadata;
  pipeline_status: PipelineStatus;
  quality: QualityMetrics;
  beat_detection?: BeatSegmentation;
  features?: FeatureSet;
  prediction?: RhythmPrediction;
  events: RhythmEvent[];
  time_series_raw: number[];
  time_series_processed: number[];
  time_axis_sec: number[];
  r_peak_indices: number[];
}

export interface ModelEvaluationMetrics {
  model_version: string;
  dataset_name: string;
  last_evaluated: string;
  overall_accuracy: number;
  overall_accuracy_ci_95?: number[];
  macro_f1: number;
  macro_f1_ci_95?: number[];
  macro_precision: number;
  macro_precision_ci_95?: number[];
  macro_recall: number;
  macro_sensitivity?: number;
  macro_sensitivity_ci_95?: number[];
  macro_specificity?: number;
  macro_specificity_ci_95?: number[];
  macro_auroc?: number;
  test_dataset_size?: number;
  unique_patients?: number;
  classes: string[];
  confusion_matrix: number[][];
  class_metrics: {
    class_name: string;
    true_count: number;
    precision: number;
    recall: number;
    sensitivity?: number;
    specificity?: number;
    f1_score: number;
    fpr: number;
    auc_roc: number;
    ci_95?: { sensitivity: number[]; specificity: number[] };
  }[];
  roc_curve: { fpr: number; tpr: number }[];
  pr_curve: { recall: number; precision: number }[];
  dataset_distribution: {
    total_recordings: number;
    train_samples: number;
    validation_samples: number;
    test_samples: number;
    total_patients?: number;
    sampling_rates_hz: number[];
    class_breakdown: { name: string; count: number; percent: number }[];
    quality_distribution: { status: string; count: number; percent: number }[];
    duration_distribution?: { range: string; count: number }[];
  };
  dataset_evidence?: {
    training: {
      name: string;
      patients: number;
      segments: number;
      recording_type: string;
      lead_configuration: string;
      sampling_rate_hz: string;
      license: string;
      source_url: string;
    };
    validation: {
      name: string;
      patients: number;
      segments: number;
      purpose: string;
    };
    test: {
      name: string;
      patients: number;
      segments: number;
      total_beats?: number;
      purpose: string;
    };
    split_methodology: string;
    dataset_limitations: string[];
  };
  external_validation?: {
    internal_validation: {
      type: string;
      cohort: string;
      accuracy: number;
      macro_f1: number;
      status: string;
      evidence_status_badge: string;
    };
    external_validation: {
      type: string;
      cohort: string;
      accuracy: number;
      sensitivity: number;
      specificity: number;
      macro_f1: number;
      status: string;
      evidence_status_badge: string;
    };
    prospective_clinical_validation: {
      type: string;
      cohort: string;
      status: string;
      evidence_status_badge: string;
      note: string;
    };
  };
  transparency_and_limitations?: {
    intended_use: string;
    intended_user: string;
    limitations: string[];
    known_failure_cases: string[];
    data_quality_requirements: string;
    human_review_required: boolean;
    expert_review_disclaimer: string;
  };
  feature_importances: { feature: string; importance: number }[];
}

export interface AnalyticsOverview {
  total_recordings: number;
  quality_distribution: Record<string, number>;
  rhythm_distribution: Record<string, number>;
  total_alerts: number;
  pending_reviews: number;
  reviewed_events: number;
  system_status: string;
}

export type DataSourceType =
  | 'LIVE_BLE'
  | 'LIVE_WIFI'
  | 'FIREBASE_CLOUD'
  | 'HISTORICAL'
  | 'DISCONNECTED'
  | 'DEMO_SIMULATED';

export type FallStatus =
  | 'MONITORING'
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED_EMERGENCY'
  | 'CANCELLED';

export interface MPU6050Sample {
  ax: number;
  ay: number;
  az: number;
  gx: number;
  gy: number;
  gz: number;
  timestamp_ms?: number;
}

export interface HardwareTelemetryPacket {
  device_id: string;
  transport: 'WIFI' | 'BLE' | 'FIREBASE';
  seq?: number;
  sampling_rate_hz: number;
  ecg_samples: number[];
  lead_off: boolean;
  mpu6050?: MPU6050Sample[];
  battery_pct?: number;
  rssi_dbm?: number;
  timestamp_ms?: number;
}

export interface FallEvent {
  fall_id: string;
  device_id: string;
  detected_at: string;
  status: FallStatus;
  impact_g: number;
  angular_velocity_dps: number;
  post_fall_immobility_sec: number;
  countdown_seconds: number;
  seconds_remaining: number;
  emergency_dispatched: boolean;
  emergency_dispatch_detail?: string | null;
  resolved_at?: string | null;
}

export interface HardwareDeviceStatus {
  device_id: string;
  connected: boolean;
  connection_status: string;
  data_source: DataSourceType;
  transport?: string | null;
  sampling_rate_hz?: number | null;
  effective_sample_rate_hz?: number | null;
  last_packet_at?: string | null;
  packets_received: number;
  missing_packets_count: number;
  packet_loss_percent: number;
  lead_off?: boolean | null;
  battery_pct?: number | null;
  rssi_dbm?: number | null;
  accel_magnitude_g?: number | null;
  gyro_magnitude_dps?: number | null;
  motion_state: string;
  active_fall_event?: FallEvent | null;
}

export interface FirebaseSyncStatus {
  configured: boolean;
  connected: boolean;
  project_id?: string | null;
  database_url?: string | null;
  backend_auth_mode?: string;
  project_id_mismatch_warning?: string | null;
  sync_state: 'SYNCED' | 'OFFLINE_BUFFERED' | 'UNCONFIGURED' | 'ERROR' | 'READY';
  queued_items: number;
  last_sync_at?: string | null;
  last_error?: string | null;
}

export interface SystemConfig {
  enable_demo_mode: boolean;
  auth_required: boolean;
  default_device_id: string;
  default_sampling_rate_hz: number;
  fall_confirmation_timeout_seconds: number;
  firebase_configured: boolean;
  firebase_project_id?: string;
  firebase_database_url?: string;
  project_id_mismatch_warning?: string | null;
}

export interface AuthUserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export type CaretakerVerificationStatus =
  | 'UNVERIFIED'
  | 'PENDING_CODE'
  | 'VERIFIED'
  | 'PROVIDER_UNAVAILABLE'
  | 'FAILED';

export type DeliveryStatus =
  | 'SENT'
  | 'FAILED'
  | 'NOT_DISPATCHED_NO_PROVIDER'
  | 'SKIPPED_UNVERIFIED';

export type SOSStatus =
  | 'ACTIVE'
  | 'DISPATCHED'
  | 'PARTIAL'
  | 'ESCALATED'
  | 'CANCELLED'
  | 'NO_VERIFIED_RECIPIENTS'
  | 'NO_PROVIDER';

export interface CaretakerRecord {
  caretaker_id: string;
  owner_uid: string;
  name: string;
  country_code: string;
  phone_number: string;
  phone_e164: string;
  relationship: string;
  is_primary: boolean;
  sos_enabled: boolean;
  verification_status: CaretakerVerificationStatus;
  verification_provider_configured: boolean;
  verification_note?: string | null;
  verified_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CaretakerListResponse {
  caretakers: CaretakerRecord[];
  sms_provider_configured: boolean;
  sos_gateway_configured: boolean;
}

export interface CaretakerDeliveryReceipt {
  caretaker_id: string;
  name: string;
  phone_e164: string;
  relationship: string;
  is_primary: boolean;
  delivery_status: DeliveryStatus;
  detail: string;
  attempted_at: string;
}

export interface SOSEventRecord {
  sos_id: string;
  owner_uid: string;
  fall_id?: string | null;
  device_id?: string | null;
  trigger_source: string;
  status: SOSStatus;
  note?: string | null;
  receipts: CaretakerDeliveryReceipt[];
  created_at: string;
  updated_at: string;
  resolved_at?: string | null;
}

export type ScreeningLevel =
  | 'NORMAL'
  | 'REVIEW_RECOMMENDED'
  | 'URGENT_EVALUATION'
  | 'REPEAT_MEASUREMENT';

export interface ECGQualityReport {
  device_id?: string | null;
  recording_id?: string | null;
  quality_label: string;
  reason: string;
  ai_action: string;
  sqi_score?: number | null;
  snr_db?: number | null;
  lead_off?: boolean | null;
  motion_interference_detected: boolean;
  missing_packets_count: number;
  packet_loss_percent: number;
  repeat_measurement_recommended: boolean;
  assessed_at: string;
}

export interface HealthScreeningAnalysis {
  analysis_id: string;
  owner_uid: string;
  recording_id?: string | null;
  device_id?: string | null;
  screening_level: ScreeningLevel;
  screening_label: string;
  bpm?: number | null;
  quality_report: ECGQualityReport;
  observations: string[];
  recommendation: string;
  alert_classification: string;
  screening_disclaimer: string;
  scope_limitation: string;
  analyzed_at: string;
}

export interface HealthTrendsResponse {
  owner_uid: string;
  total_sessions_analyzed: number;
  comparison: {
    previous_bpm?: number | null;
    current_bpm?: number | null;
    delta_bpm?: number | null;
    percent_change?: number | null;
    significant_change_detected: boolean;
    observation: string;
    recommendation: string;
  };
  daily_trends: {
    date: string;
    sessions_count: number;
    avg_bpm?: number | null;
    min_bpm?: number | null;
    max_bpm?: number | null;
    avg_sqi?: number | null;
  }[];
  weekly_trends: {
    week: string;
    sessions_count: number;
    avg_bpm?: number | null;
    avg_sqi?: number | null;
  }[];
  quality_history: {
    session_id: string;
    name: string;
    timestamp: string;
    bpm?: number | null;
    sqi_score: number;
    quality_status: string;
    screening_category: string;
  }[];
}

export interface DigitalHealthReport {
  report_id: string;
  owner_uid: string;
  session_id: string;
  recording_id?: string | null;
  patient_name: string;
  patient_id?: string | null;
  patient_age?: number | null;
  device_id?: string | null;
  bpm?: number | null;
  waveform_summary: string;
  signal_quality_status: string;
  sqi_score?: number | null;
  historical_trend_summary: string;
  ai_observations: string[];
  screening_level: ScreeningLevel;
  alert_classification: string;
  professional_review_recommendation: string;
  screening_disclaimer: string;
  scope_limitation: string;
  automated_duration_sec?: number | null;
  created_at: string;
}

export interface ScreeningSessionRecord {
  session_id: string;
  owner_uid: string;
  device_id: string;
  patient_name: string;
  patient_id?: string | null;
  patient_age?: number | null;
  notes?: string | null;
  status: string;
  started_at: string;
  completed_at?: string | null;
  automated_duration_sec?: number | null;
  manual_benchmark_sec: number;
  time_saved_sec?: number | null;
  time_saved_percent?: number | null;
  recording_id?: string | null;
  report_id?: string | null;
  screening_level?: ScreeningLevel | null;
  bpm?: number | null;
}

export interface ScreeningTimeAnalyticsResponse {
  owner_uid: string;
  total_completed_sessions: number;
  avg_automated_duration_sec?: number | null;
  manual_benchmark_sec: number;
  avg_time_saved_sec?: number | null;
  avg_time_saved_percent?: number | null;
  note: string;
  sessions: ScreeningSessionRecord[];
}

export type UserRole = 'USER' | 'CARETAKER' | 'ADMIN';

export interface ProductCatalogItem {
  product_id: string;
  slug: string;
  name: string;
  tagline: string;
  status: 'PRODUCTION_HARDWARE' | 'IN_DEVELOPMENT';
  category: string;
  sensors: string[];
  connectivity: string[];
  mcu: string;
  latest_firmware_version: string;
  hardware_version: string;
  ble_service_uuid?: string | null;
  summary: string;
  safety_note: string;
}

export interface RegisteredDeviceRecord {
  device_id: string;
  product_id: string;
  owner_uid: string;
  nickname: string;
  hardware_version: string;
  firmware_version: string;
  ble_status: string;
  wifi_status: string;
  cloud_status: string;
  pairing_status: string;
  wifi_ssid?: string | null;
  last_sync_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccountSettingsRecord {
  uid: string;
  display_name?: string | null;
  email?: string | null;
  role: UserRole;
  theme: 'light' | 'dark';
  default_device_id: string;
  notify_fall_alerts: boolean;
  notify_quality_warnings: boolean;
  notify_rhythm_alerts: boolean;
  emergency_contact_note?: string | null;
  updated_at: string;
}

export interface FirmwareReleaseInfo {
  product_id: string;
  version: string;
  released_at: string;
  mcu: string;
  sampling_rate_hz: number;
  imu_rate_hz: number;
  ble_service_uuid: string;
  ble_telemetry_uuid: string;
  ble_wifi_prov_uuid: string;
  features: string[];
  safety_notice: string;
}

export interface AuditLogEntry {
  audit_id: string;
  uid: string;
  action: string;
  resource: string;
  detail: string;
  timestamp: string;
}

