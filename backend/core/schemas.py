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

