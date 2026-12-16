from __future__ import annotations

"""
Pydantic data models and schemas for CardioSense.
Defines types for ECG signals, quality assessment, beat detection,
features, rhythm classification, alerts, and evaluation metrics.
"""

from enum import Enum
from typing import List, Optional, Dict, Any
from pydantic import BaseModel, Field
from datetime import datetime


class SignalQualityStatus(str, Enum):
    GOOD = "GOOD"
    NEEDS_REVIEW = "NEEDS REVIEW"
    INSUFFICIENT = "INSUFFICIENT"


class RhythmCategory(str, Enum):
    NORMAL_SINUS = "NORMAL_SINUS_RHYTHM"
    ATRIAL_FIBRIL = "ATRIAL_FIBRIL"
    SINUS_BRADYCARDIA = "SINUS_BRADYCARDIA"
    SINUS_TACHYCARDIA = "SINUS_TACHYCARDIA"
    VENTRICULAR_ECTOPY = "VENTRICULAR_ECTOPY"
    INSUFFICIENT_QUALITY = "INSUFFICIENT_QUALITY"


class ReviewStatus(str, Enum):
    NEW = "NEW"
    NEEDS_REVIEW = "NEEDS_REVIEW"
    REVIEWED = "REVIEWED"
    DISMISSED = "DISMISSED"


class AlertSeverity(str, Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class QualityMetrics(BaseModel):
    overall_sqi: float = Field(..., ge=0.0, le=100.0, description="Overall Signal Quality Index (0-100)")
    status: SignalQualityStatus
    snr_db: float = Field(..., description="Estimated Signal-to-Noise Ratio in dB")
    baseline_wander_ratio: float = Field(..., description="Proportion of low-frequency wander vs total energy")
    high_freq_noise_ratio: float = Field(..., description="Proportion of EMG / powerline high-frequency noise")
    flatline_percentage: float = Field(..., description="Percentage of signal identified as flatline or clipping")
    missing_samples_count: int = Field(0, description="Count of detected missing or NaN samples")
    explanation: str = Field(..., description="Human-readable clinical rationale for the quality assessment")
    is_reliable_for_ai: bool = Field(..., description="Whether the signal meets standards for downstream AI screening")


class RPeak(BaseModel):
    sample_index: int
    timestamp_sec: float
    amplitude_mv: float
    rr_interval_ms: Optional[float] = None
    is_ectopic: bool = False


class BeatSegmentation(BaseModel):
    total_beats: int
    mean_hr_bpm: float
    min_hr_bpm: float
    max_hr_bpm: float
    hrv_sdnn_ms: float
    hrv_rmssd_ms: float
    hrv_pnn50_percent: float
    r_peaks: List[RPeak]


class FeatureSet(BaseModel):
    mean_rr_ms: float
    median_rr_ms: float
    sdnn_ms: float
    rmssd_ms: float
    pnn50_percent: float
    rr_cv_percent: float  # Coefficient of variation (RR std / RR mean)
    qrs_width_mean_ms: float
    r_peak_amplitude_mean_mv: float
    spectral_entropy: float
    lf_hf_ratio: Optional[float] = None
    top_contributing_features: Dict[str, float] = {}


class RhythmPrediction(BaseModel):
    category: RhythmCategory
    display_name: str
    confidence: float = Field(..., ge=0.0, le=1.0)
    uncertainty_score: float = Field(..., ge=0.0, le=1.0, description="Epistemic/aleatoric uncertainty estimate")
    is_uncertain: bool
    model_version: str
    probabilities: Dict[str, float]
    clinical_evidence: List[str]
    safety_disclaimer: str = "CardioSense is a screening Proof of Concept and not a diagnostic device. Clinical review is required."


class PipelineStageStatus(str, Enum):
    PENDING = "PENDING"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    WITHHELD = "WITHHELD"


class PipelineStatus(BaseModel):
    data_ingestion: PipelineStageStatus
    signal_validation: PipelineStageStatus
    quality_assessment: PipelineStageStatus
    preprocessing: PipelineStageStatus
    beat_detection: PipelineStageStatus
    feature_extraction: PipelineStageStatus
    ai_screening: PipelineStageStatus
    messages: List[str] = []


class RhythmEvent(BaseModel):
    event_id: str
    recording_id: str
    owner_uid: Optional[str] = None
    timestamp_sec: float
    duration_sec: float
    category: RhythmCategory
    severity: AlertSeverity
    confidence: float
    quality_status: SignalQualityStatus
    review_status: ReviewStatus
    reviewer_notes: Optional[str] = None
    snippet_start_idx: int
    snippet_end_idx: int
    evidence_summary: str


class RecordingMetadata(BaseModel):
    id: str
    name: str
    description: Optional[str] = None
    created_at: datetime
    sampling_rate_hz: float
    duration_seconds: float
    total_samples: int
    source: str  # "LIVE_BLE", "LIVE_WIFI", "FIREBASE_CLOUD", "USER_UPLOAD", or "SAMPLE_DATASET"
    quality_status: SignalQualityStatus
    screening_category: Optional[RhythmCategory] = None
    mean_heart_rate: Optional[float] = None
    is_demo: bool = False
    device_id: Optional[str] = None
    owner_uid: Optional[str] = None


class CompleteAnalysisResult(BaseModel):
    recording_id: str
    metadata: RecordingMetadata
    pipeline_status: PipelineStatus
    quality: QualityMetrics
    beat_detection: Optional[BeatSegmentation] = None
    features: Optional[FeatureSet] = None
    prediction: Optional[RhythmPrediction] = None
    events: List[RhythmEvent] = []
    # Signal previews (downsampled for lightweight transfer)
    time_series_raw: List[float] = []
    time_series_processed: List[float] = []
    time_axis_sec: List[float] = []
    r_peak_indices: List[int] = []


# --- Hardware, MPU6050 Fall Detection & Firebase Sync Schemas ---

class DataSourceType(str, Enum):
    LIVE_BLE = "LIVE_BLE"
    LIVE_WIFI = "LIVE_WIFI"
    FIREBASE_CLOUD = "FIREBASE_CLOUD"
    HISTORICAL = "HISTORICAL"
    DISCONNECTED = "DISCONNECTED"
    DEMO_SIMULATED = "DEMO_SIMULATED"


class FallStatus(str, Enum):
    MONITORING = "MONITORING"
    PENDING_CONFIRMATION = "PENDING_CONFIRMATION"
    CONFIRMED_EMERGENCY = "CONFIRMED_EMERGENCY"
    CANCELLED = "CANCELLED"


class MPU6050Sample(BaseModel):
    ax: float = Field(..., description="X-axis acceleration in g")
    ay: float = Field(..., description="Y-axis acceleration in g")
    az: float = Field(..., description="Z-axis acceleration in g")
    gx: float = Field(0.0, description="X-axis angular velocity in deg/s")
    gy: float = Field(0.0, description="Y-axis angular velocity in deg/s")
    gz: float = Field(0.0, description="Z-axis angular velocity in deg/s")
    timestamp_ms: Optional[int] = None


class HardwareTelemetryPacket(BaseModel):
    device_id: str = Field(..., min_length=1, max_length=64)
    transport: str = Field("WIFI", description="Transport channel: WIFI, BLE, or FIREBASE")
    seq: Optional[int] = Field(None, ge=0, description="Monotonic packet sequence number for loss tracking")
    sampling_rate_hz: float = Field(250.0, gt=0, le=2000.0)
    ecg_samples: List[float] = Field(default_factory=list, description="AD8232 ECG voltage samples (mV or normalized)")
    lead_off: bool = Field(False, description="AD8232 LO+/LO- electrode detachment indicator")
    mpu6050: List[MPU6050Sample] = Field(default_factory=list, description="MPU6050 6-axis IMU samples")
    battery_pct: Optional[float] = Field(None, ge=0.0, le=100.0)
    rssi_dbm: Optional[int] = None
    timestamp_ms: Optional[int] = None
    missed_samples: Optional[int] = Field(None, ge=0, description="Missed 250 Hz timer ticks reported by firmware")
    queue_dropped_packets: Optional[int] = Field(None, ge=0, description="Failed xQueueSend drops on firmware")
    local_bpm: Optional[float] = Field(None, ge=0.0, le=300.0, description="Edge-computed BPM on ESP32-C3")
    local_quality: Optional[str] = Field(None, description="Edge signal quality status label")


class FallEvent(BaseModel):
    fall_id: str
    device_id: str
    owner_uid: Optional[str] = None
    detected_at: datetime
    status: FallStatus
    impact_g: float
    angular_velocity_dps: float
    post_fall_immobility_sec: float
    countdown_seconds: int
    seconds_remaining: int
    emergency_dispatched: bool = False
    emergency_dispatch_detail: Optional[str] = None
    resolved_at: Optional[datetime] = None


class HardwareDeviceStatus(BaseModel):
    device_id: str
    owner_uid: Optional[str] = None
    connected: bool
    connection_status: str  # "CONNECTED", "LEAD_OFF", "RECONNECTING", "DISCONNECTED"
    data_source: DataSourceType
    transport: Optional[str] = None
    sampling_rate_hz: Optional[float] = None
    effective_sample_rate_hz: Optional[float] = None
    last_packet_at: Optional[datetime] = None
    packets_received: int = 0
    missing_packets_count: int = 0
    packet_loss_percent: float = 0.0
    lead_off: Optional[bool] = None
    battery_pct: Optional[float] = None
    rssi_dbm: Optional[int] = None
    accel_magnitude_g: Optional[float] = None
    gyro_magnitude_dps: Optional[float] = None
    motion_state: str = "Unavailable"
    active_fall_event: Optional[FallEvent] = None


class FirebaseSyncStatus(BaseModel):
    configured: bool
    connected: bool
    project_id: Optional[str] = None
    database_url: Optional[str] = None
    backend_auth_mode: str = "NONE"  # "SERVICE_ACCOUNT", "AUTH_TOKEN", "USER_TOKEN", "NONE"
    project_id_mismatch_warning: Optional[str] = None
    sync_state: str  # "SYNCED", "OFFLINE_BUFFERED", "UNCONFIGURED", "ERROR"
    queued_items: int = 0
    last_sync_at: Optional[datetime] = None
    last_error: Optional[str] = None


# --- Caretaker & Verified SOS Notification Schemas ---

class CaretakerVerificationStatus(str, Enum):
    UNVERIFIED = "UNVERIFIED"
    PENDING_CODE = "PENDING_CODE"
    VERIFIED = "VERIFIED"
    PROVIDER_UNAVAILABLE = "PROVIDER_UNAVAILABLE"
    FAILED = "FAILED"


class DeliveryStatus(str, Enum):
    SENT = "SENT"
    FAILED = "FAILED"
    NOT_DISPATCHED_NO_PROVIDER = "NOT_DISPATCHED_NO_PROVIDER"
    SKIPPED_UNVERIFIED = "SKIPPED_UNVERIFIED"


class SOSStatus(str, Enum):
    ACTIVE = "ACTIVE"
    DISPATCHED = "DISPATCHED"
    PARTIAL = "PARTIAL"
    ESCALATED = "ESCALATED"
    CANCELLED = "CANCELLED"
    NO_VERIFIED_RECIPIENTS = "NO_VERIFIED_RECIPIENTS"
    NO_PROVIDER = "NO_PROVIDER"


class CaretakerRecord(BaseModel):
    caretaker_id: str
    owner_uid: str
    name: str
    country_code: str
    phone_number: str
    phone_e164: str
    relationship: str
    is_primary: bool = False
    sos_enabled: bool = False
    verification_status: CaretakerVerificationStatus = CaretakerVerificationStatus.UNVERIFIED
    verification_provider_configured: bool = False
    verification_note: Optional[str] = None
    verified_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class CaretakerCreateRequest(BaseModel):
    name: str
    country_code: str
    phone_number: str
    relationship: str
    is_primary: bool = False


class CaretakerUpdateRequest(BaseModel):
    name: Optional[str] = None
    country_code: Optional[str] = None
    phone_number: Optional[str] = None
    relationship: Optional[str] = None
    is_primary: Optional[bool] = None
    sos_enabled: Optional[bool] = None


class CaretakerVerifyRequest(BaseModel):
    caretaker_id: str
    action: str = "send"  # "send" | "confirm"
    otp_code: Optional[str] = None
    enable_sos_on_verify: bool = True


class CaretakerListResponse(BaseModel):
    caretakers: List[CaretakerRecord]
    sms_provider_configured: bool
    sos_gateway_configured: bool


class CaretakerDeliveryReceipt(BaseModel):
    caretaker_id: str
    name: str
    phone_e164: str
    relationship: str
    is_primary: bool
    delivery_status: DeliveryStatus
    detail: str
    attempted_at: datetime


class SOSEventRecord(BaseModel):
    sos_id: str
    owner_uid: str
    fall_id: Optional[str] = None
    device_id: Optional[str] = None
    trigger_source: str = "MANUAL"  # "FALL_DETECTION" | "MANUAL"
    status: SOSStatus
    note: Optional[str] = None
    receipts: List[CaretakerDeliveryReceipt] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
    resolved_at: Optional[datetime] = None


class SOSTriggerRequest(BaseModel):
    fall_id: Optional[str] = None
    device_id: Optional[str] = None
    trigger_source: str = "MANUAL"
    note: Optional[str] = None
    caretaker_ids: Optional[List[str]] = None


class SOSCancelRequest(BaseModel):
    sos_id: Optional[str] = None
    fall_id: Optional[str] = None
    reason: Optional[str] = None


class SOSEscalateRequest(BaseModel):
    sos_id: str
    note: Optional[str] = None


# --- PS-01 AI HealthBox Screening, Quality, Trends, Reports & Time Analytics ---

class ScreeningLevel(str, Enum):
    NORMAL = "NORMAL"
    REVIEW_RECOMMENDED = "REVIEW_RECOMMENDED"
    URGENT_EVALUATION = "URGENT_EVALUATION"
    REPEAT_MEASUREMENT = "REPEAT_MEASUREMENT"


class ScreeningStartRequest(BaseModel):
    device_id: Optional[str] = None
    patient_name: str = "Unassigned Patient"
    patient_id: Optional[str] = None
    patient_age: Optional[int] = None
    manual_benchmark_sec: float = 180.0
    notes: Optional[str] = None


class ScreeningStopRequest(BaseModel):
    session_id: str
    recording_id: Optional[str] = None


class ECGQualityReport(BaseModel):
    device_id: Optional[str] = None
    recording_id: Optional[str] = None
    quality_label: str  # "GOOD" | "NEEDS_REVIEW" | "POOR_QUALITY" | "UNAVAILABLE"
    reason: str
    ai_action: str  # "Proceed with Screening" | "Repeat Measurement" | "Connect Sensor"
    sqi_score: Optional[float] = None
    snr_db: Optional[float] = None
    lead_off: Optional[bool] = None
    motion_interference_detected: bool = False
    missing_packets_count: int = 0
    packet_loss_percent: float = 0.0
    repeat_measurement_recommended: bool = False
    assessed_at: datetime


class LiveBPMResponse(BaseModel):
    device_id: str
    connection_status: str
    data_source: str
    bpm: Optional[int] = None
    min_bpm: Optional[float] = None
    max_bpm: Optional[float] = None
    mean_rr_ms: Optional[float] = None
    sqi_status: str = "UNAVAILABLE"
    is_available: bool = False
    timestamp: datetime


class HealthAnalyzeRequest(BaseModel):
    recording_id: Optional[str] = None
    device_id: Optional[str] = None


class HealthScreeningAnalysis(BaseModel):
    analysis_id: str
    owner_uid: str
    recording_id: Optional[str] = None
    device_id: Optional[str] = None
    screening_level: ScreeningLevel
    screening_label: str
    bpm: Optional[int] = None
    quality_report: ECGQualityReport
    observations: List[str] = Field(default_factory=list)
    recommendation: str
    alert_classification: str
    screening_disclaimer: str = "AI screening support only — not a medical diagnosis."
    scope_limitation: str = (
        "Uses ESP32-C3 + AD8232 ECG and MPU6050 motion sensors only (no SpO2 or temperature sensor)."
    )
    analyzed_at: datetime


class TrendComparisonSummary(BaseModel):
    previous_bpm: Optional[float] = None
    current_bpm: Optional[float] = None
    delta_bpm: Optional[float] = None
    percent_change: Optional[float] = None
    significant_change_detected: bool = False
    observation: str
    recommendation: str


class DailyTrendBucket(BaseModel):
    date: str
    sessions_count: int
    avg_bpm: Optional[float] = None
    min_bpm: Optional[float] = None
    max_bpm: Optional[float] = None
    avg_sqi: Optional[float] = None


class WeeklyTrendBucket(BaseModel):
    week: str
    sessions_count: int
    avg_bpm: Optional[float] = None
    avg_sqi: Optional[float] = None


class QualityHistoryPoint(BaseModel):
    session_id: str
    name: str
    timestamp: datetime
    bpm: Optional[float] = None
    sqi_score: float
    quality_status: str
    screening_category: str


class HealthTrendsResponse(BaseModel):
    owner_uid: str
    total_sessions_analyzed: int
    comparison: TrendComparisonSummary
    daily_trends: List[DailyTrendBucket] = Field(default_factory=list)
    weekly_trends: List[WeeklyTrendBucket] = Field(default_factory=list)
    quality_history: List[QualityHistoryPoint] = Field(default_factory=list)


class DigitalHealthReport(BaseModel):
    report_id: str
    owner_uid: str
    session_id: str
    recording_id: Optional[str] = None
    patient_name: str
    patient_id: Optional[str] = None
    patient_age: Optional[int] = None
    device_id: Optional[str] = None
    bpm: Optional[int] = None
    waveform_summary: str
    signal_quality_status: str
    sqi_score: Optional[float] = None
    historical_trend_summary: str
    ai_observations: List[str] = Field(default_factory=list)
    screening_level: ScreeningLevel
    alert_classification: str
    professional_review_recommendation: str
    screening_disclaimer: str
    scope_limitation: str
    automated_duration_sec: Optional[float] = None
    created_at: datetime


class ScreeningSessionRecord(BaseModel):
    session_id: str
    owner_uid: str
    device_id: str
    patient_name: str
    patient_id: Optional[str] = None
    patient_age: Optional[int] = None
    notes: Optional[str] = None
    status: str  # "ACTIVE" | "COMPLETED"
    started_at: datetime
    completed_at: Optional[datetime] = None
    automated_duration_sec: Optional[float] = None
    manual_benchmark_sec: float = 180.0
    time_saved_sec: Optional[float] = None
    time_saved_percent: Optional[float] = None
    recording_id: Optional[str] = None
    report_id: Optional[str] = None
    screening_level: Optional[ScreeningLevel] = None
    bpm: Optional[int] = None


class ScreeningTimeAnalyticsResponse(BaseModel):
    owner_uid: str
    total_completed_sessions: int
    avg_automated_duration_sec: Optional[float] = None
    manual_benchmark_sec: float = 180.0
    avg_time_saved_sec: Optional[float] = None
    avg_time_saved_percent: Optional[float] = None
    note: str
    sessions: List[ScreeningSessionRecord] = Field(default_factory=list)


# --- Universal Ecosystem Schemas (Products, Multi-Device Registry, Provisioning, Settings, Audit) ---

class ProductCatalogItem(BaseModel):
    product_id: str
    slug: str
    name: str
    tagline: str
    status: str  # "PRODUCTION_HARDWARE" | "IN_DEVELOPMENT"
    category: str
    sensors: List[str]
    connectivity: List[str]
    mcu: str
    latest_firmware_version: str
    hardware_version: str
    ble_service_uuid: Optional[str] = None
    summary: str
    safety_note: str


class RegisteredDeviceRecord(BaseModel):
    device_id: str
    product_id: str
    owner_uid: str
    nickname: str
    hardware_version: str
    firmware_version: str
    ble_status: str = "DISCONNECTED"
    wifi_status: str = "DISCONNECTED"
    cloud_status: str = "UNSYNCED"
    pairing_status: str = "UNPAIRED"  # "PAIRED" | "UNPAIRED"
    wifi_ssid: Optional[str] = None
    last_sync_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class DeviceRegisterRequest(BaseModel):
    device_id: str
    product_id: str = "prod_cardiosense_ecg_v1"
    nickname: Optional[str] = None
    hardware_version: str = "ESP32-C3-AD8232-MPU6050-r1"
    firmware_version: str = "3.1.0"


class DevicePairRequest(BaseModel):
    device_id: str
    transport: str = "BLE"  # "BLE" | "WIFI"


class WifiProvisionRequest(BaseModel):
    device_id: str
    ssid: str
    channel: str = "WEB_BLUETOOTH_BLE"  # "WEB_BLUETOOTH_BLE" | "SERIAL_USB" | "MANUAL"
    provisioned: bool = True


class AccountSettingsRecord(BaseModel):
    uid: str
    display_name: Optional[str] = None
    email: Optional[str] = None
    role: str = "USER"
    theme: str = "light"
    default_device_id: str = "esp32c3-patch-01"
    notify_fall_alerts: bool = True
    notify_quality_warnings: bool = True
    notify_rhythm_alerts: bool = True
    emergency_contact_note: Optional[str] = None
    updated_at: datetime


class AccountSettingsUpdateRequest(BaseModel):
    display_name: Optional[str] = None
    theme: Optional[str] = None
    default_device_id: Optional[str] = None
    notify_fall_alerts: Optional[bool] = None
    notify_quality_warnings: Optional[bool] = None
    notify_rhythm_alerts: Optional[bool] = None
    emergency_contact_note: Optional[str] = None


class FirmwareReleaseInfo(BaseModel):
    product_id: str
    version: str
    released_at: str
    mcu: str
    sampling_rate_hz: int
    imu_rate_hz: int
    ble_service_uuid: str
    ble_telemetry_uuid: str
    ble_wifi_prov_uuid: str
    features: List[str]
    safety_notice: str


class AuditLogEntry(BaseModel):
    audit_id: str
    uid: str
    action: str
    resource: str
    detail: str
    timestamp: datetime


class ContactInquiryRequest(BaseModel):
    name: str
    email: str
    subject: str
    message: str
