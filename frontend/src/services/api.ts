import {
  RecordingMetadata,
  CompleteAnalysisResult,
  RhythmEvent,
  ModelEvaluationMetrics,
  AnalyticsOverview,
  ReviewStatus,
  HardwareTelemetryPacket,
  HardwareDeviceStatus,
  FallEvent,
  FirebaseSyncStatus,
  SystemConfig,
  CaretakerListResponse,
  CaretakerRecord,
  SOSEventRecord,
  ScreeningSessionRecord,
  ECGQualityReport,
  HealthScreeningAnalysis,
  HealthTrendsResponse,
  DigitalHealthReport,
  ScreeningTimeAnalyticsResponse,
  ProductCatalogItem,
  RegisteredDeviceRecord,
  AccountSettingsRecord,
  FirmwareReleaseInfo,
  AuditLogEntry,
} from '../types/ecg';
import { firebaseAuth } from './firebaseAuth';

const rawBase = import.meta.env.VITE_API_BASE_URL || '';
const API_BASE = rawBase ? `${rawBase.replace(/\/+$/, '')}/api` : '/api';

async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await firebaseAuth.getIdToken(false);
  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let res = await fetch(url, { ...init, headers });
  if (res.status === 401 && token) {
    const freshToken = await firebaseAuth.getIdToken(true);
    if (freshToken && freshToken !== token) {
      headers.set('Authorization', `Bearer ${freshToken}`);
      res = await fetch(url, { ...init, headers });
    }
  }
  return res;
}

export const api = {
  // Recordings
  async getRecordings(): Promise<RecordingMetadata[]> {
    const res = await authFetch(`${API_BASE}/recordings`);
    if (!res.ok) throw new Error('Failed to fetch recordings');
    return res.json();
  },

  async getRecording(id: string): Promise<RecordingMetadata> {
    const res = await authFetch(`${API_BASE}/recordings/${id}`);
    if (!res.ok) throw new Error(`Failed to fetch recording ${id}`);
    return res.json();
  },

  async deleteRecording(id: string): Promise<void> {
    const res = await authFetch(`${API_BASE}/recordings/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error(`Failed to delete recording ${id}`);
  },

  async uploadRecording(
    file: File,
    samplingRateHz: number = 250,
    signalColumn?: string,
    name?: string,
    description?: string
  ): Promise<CompleteAnalysisResult> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('sampling_rate_hz', samplingRateHz.toString());
    if (signalColumn) formData.append('signal_column', signalColumn);
    if (name) formData.append('name', name);
    if (description) formData.append('description', description);

    const res = await authFetch(`${API_BASE}/recordings/upload`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to upload ECG recording' }));
      throw new Error(err.detail || 'Upload failed');
    }
    return res.json();
  },

  // Analysis
  async getAnalysis(recordingId: string): Promise<CompleteAnalysisResult> {
    const res = await authFetch(`${API_BASE}/analysis/${recordingId}`);
    if (!res.ok) throw new Error(`Failed to fetch analysis for ${recordingId}`);
    return res.json();
  },

  async triggerAnalysis(recordingId: string): Promise<CompleteAnalysisResult> {
    const res = await authFetch(`${API_BASE}/analysis/${recordingId}`, { method: 'POST' });
    if (!res.ok) throw new Error(`Failed to run analysis for ${recordingId}`);
    return res.json();
  },

  // Alerts & Events
  async getAlerts(): Promise<RhythmEvent[]> {
    const res = await authFetch(`${API_BASE}/alerts`);
    if (!res.ok) throw new Error('Failed to fetch alerts');
    return res.json();
  },

  async reviewAlert(
    eventId: string,
    status: ReviewStatus,
    reviewerNotes?: string
  ): Promise<RhythmEvent> {
    const res = await authFetch(`${API_BASE}/alerts/${eventId}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, reviewer_notes: reviewerNotes }),
    });
    if (!res.ok) throw new Error('Failed to update alert review status');
    return res.json();
  },

  // Model Evaluation & Overview
  async getModelEvaluation(): Promise<ModelEvaluationMetrics> {
    const res = await fetch(`${API_BASE}/models/evaluation`);
    if (!res.ok) throw new Error('Failed to fetch model evaluation');
    return res.json();
  },

  async getAnalyticsOverview(): Promise<AnalyticsOverview> {
    const res = await authFetch(`${API_BASE}/analytics/overview`);
    if (!res.ok) throw new Error('Failed to fetch analytics overview');
    return res.json();
  },

  // System & Auth Integration
  async getSystemConfig(): Promise<SystemConfig> {
    const res = await fetch(`${API_BASE}/system/config`);
    if (!res.ok) throw new Error('Failed to fetch system config');
    return res.json();
  },

  async getAuthProfile(): Promise<{
    uid: string;
    email: string | null;
    name: string | null;
    picture: string | null;
    hydrated_sessions: number;
  }> {
    const res = await authFetch(`${API_BASE}/auth/me`);
    if (!res.ok) throw new Error('Authentication verification failed');
    return res.json();
  },

  async claimDevice(deviceId: string): Promise<void> {
    const res = await authFetch(`${API_BASE}/devices/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to claim device' }));
      throw new Error(err.detail || 'Failed to claim device');
    }
  },

  // Hardware Telemetry
  async getHardwareStatus(deviceId?: string): Promise<HardwareDeviceStatus> {
    const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
    const res = await authFetch(`${API_BASE}/hardware/status${qs}`);
    if (!res.ok) throw new Error('Failed to fetch hardware status');
    return res.json();
  },

  async postHardwareTelemetry(packet: HardwareTelemetryPacket): Promise<any> {
    const res = await authFetch(`${API_BASE}/hardware/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(packet),
    });
    if (!res.ok) throw new Error('Failed to send telemetry packet');
    return res.json();
  },

  async saveHardwareSession(deviceId?: string, name?: string): Promise<CompleteAnalysisResult> {
    const res = await authFetch(`${API_BASE}/hardware/session/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId, name }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to save hardware session' }));
      throw new Error(err.detail || 'Failed to save hardware session');
    }
    return res.json();
  },

  async resetHardwareSession(deviceId?: string): Promise<void> {
    const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
    const res = await authFetch(`${API_BASE}/hardware/session/reset${qs}`, { method: 'POST' });
    if (!res.ok) throw new Error('Failed to reset hardware session');
  },

  // Fall Detection
  async getFallHistory(deviceId?: string): Promise<FallEvent[]> {
    const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
    const res = await authFetch(`${API_BASE}/fall/history${qs}`);
    if (!res.ok) throw new Error('Failed to fetch fall history');
    return res.json();
  },

  async cancelFallAlert(fallId: string): Promise<FallEvent> {
    const res = await authFetch(`${API_BASE}/fall/${encodeURIComponent(fallId)}/cancel`, { method: 'POST' });
    if (!res.ok) throw new Error('Failed to cancel fall alert');
    return res.json();
  },

  async confirmFallAlert(fallId: string): Promise<FallEvent> {
    const res = await authFetch(`${API_BASE}/fall/${encodeURIComponent(fallId)}/confirm`, { method: 'POST' });
    if (!res.ok) throw new Error('Failed to confirm fall alert');
    return res.json();
  },

  async dismissFallOverlay(deviceId?: string): Promise<void> {
    const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
    await authFetch(`${API_BASE}/fall/dismiss${qs}`, { method: 'POST' });
  },

  // Firebase Realtime Database Sync
  async getFirebaseStatus(): Promise<FirebaseSyncStatus> {
    const res = await authFetch(`${API_BASE}/firebase/status`);
    if (!res.ok) throw new Error('Failed to fetch Firebase status');
    return res.json();
  },

  async testFirebaseConnection(): Promise<FirebaseSyncStatus> {
    const res = await authFetch(`${API_BASE}/firebase/test`, { method: 'POST' });
    if (!res.ok) throw new Error('Failed to test Firebase connection');
    return res.json();
  },

  async syncFirebaseNow(): Promise<{
    flushed_writes: number;
    hydrated_sessions: number;
    firebase_status: FirebaseSyncStatus;
  }> {
    const res = await authFetch(`${API_BASE}/firebase/sync`, { method: 'POST' });
    if (!res.ok) throw new Error('Failed to sync Firebase');
    return res.json();
  },

  async getFirebaseHistory(): Promise<{
    status: FirebaseSyncStatus;
    sessions: any[];
    fall_events: FallEvent[];
    alerts: any[];
  }> {
    const res = await authFetch(`${API_BASE}/firebase/history`);
    if (!res.ok) throw new Error('Failed to fetch Firebase history');
    return res.json();
  },

  // Caretakers & Verified SOS Notifications (/api/v1/*)
  async getCaretakers(): Promise<CaretakerListResponse> {
    const res = await authFetch(`${API_BASE}/v1/caretakers`);
    if (!res.ok) throw new Error('Failed to load caretakers');
    return res.json();
  },

  async createCaretaker(payload: {
    name: string;
    country_code: string;
    phone_number: string;
    relationship: string;
    is_primary: boolean;
  }): Promise<CaretakerRecord> {
    const res = await authFetch(`${API_BASE}/v1/caretakers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to add caretaker' }));
      throw new Error(err.detail || 'Failed to add caretaker');
    }
    return res.json();
  },

  async updateCaretaker(
    caretakerId: string,
    payload: {
      name?: string;
      country_code?: string;
      phone_number?: string;
      relationship?: string;
      is_primary?: boolean;
      sos_enabled?: boolean;
    }
  ): Promise<CaretakerRecord> {
    const res = await authFetch(`${API_BASE}/v1/caretakers/${encodeURIComponent(caretakerId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to update caretaker' }));
      throw new Error(err.detail || 'Failed to update caretaker');
    }
    return res.json();
  },

  async deleteCaretaker(caretakerId: string): Promise<void> {
    const res = await authFetch(`${API_BASE}/v1/caretakers/${encodeURIComponent(caretakerId)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to delete caretaker' }));
      throw new Error(err.detail || 'Failed to delete caretaker');
    }
  },

  async verifyCaretakerPhone(payload: {
    caretaker_id: string;
    action: 'send' | 'confirm';
    otp_code?: string;
    enable_sos_on_verify?: boolean;
  }): Promise<{
    caretaker: CaretakerRecord;
    sms_sent: boolean;
    provider_configured: boolean;
    message: string;
  }> {
    const res = await authFetch(`${API_BASE}/v1/caretakers/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Phone verification failed' }));
      throw new Error(err.detail || 'Phone verification failed');
    }
    return res.json();
  },

  async getSosHistory(): Promise<SOSEventRecord[]> {
    const res = await authFetch(`${API_BASE}/v1/sos/history`);
    if (!res.ok) throw new Error('Failed to load SOS delivery history');
    return res.json();
  },

  async triggerSos(payload: {
    fall_id?: string;
    device_id?: string;
    trigger_source?: string;
    note?: string;
    caretaker_ids?: string[];
  }): Promise<SOSEventRecord> {
    const res = await authFetch(`${API_BASE}/v1/sos/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to trigger SOS' }));
      throw new Error(err.detail || 'Failed to trigger SOS');
    }
    return res.json();
  },

  async cancelSos(payload: {
    sos_id?: string;
    fall_id?: string;
    reason?: string;
  }): Promise<SOSEventRecord> {
    const res = await authFetch(`${API_BASE}/v1/sos/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to cancel SOS' }));
      throw new Error(err.detail || 'Failed to cancel SOS');
    }
    return res.json();
  },

  async escalateSos(payload: {
    sos_id: string;
    note?: string;
  }): Promise<SOSEventRecord> {
    const res = await authFetch(`${API_BASE}/v1/sos/escalate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to escalate SOS' }));
      throw new Error(err.detail || 'Failed to escalate SOS');
    }
    return res.json();
  },

  // PS-01 Screening, Quality, Trends, Reports & Time Analytics (/api/v1/*)
  async startScreening(payload: {
    device_id?: string;
    patient_name: string;
    patient_id?: string;
    patient_age?: number;
    manual_benchmark_sec?: number;
    notes?: string;
  }): Promise<ScreeningSessionRecord> {
    const res = await authFetch(`${API_BASE}/v1/screening/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to start screening' }));
      throw new Error(err.detail || 'Failed to start screening');
    }
    return res.json();
  },

  async stopScreening(payload: {
    session_id: string;
    recording_id?: string;
  }): Promise<{
    session: ScreeningSessionRecord;
    analysis: HealthScreeningAnalysis;
    report: DigitalHealthReport;
  }> {
    const res = await authFetch(`${API_BASE}/v1/screening/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to stop screening' }));
      throw new Error(err.detail || 'Failed to stop screening');
    }
    return res.json();
  },

  async getEcgQuality(params?: { deviceId?: string; recordingId?: string }): Promise<ECGQualityReport> {
    const qs = new URLSearchParams();
    if (params?.deviceId) qs.set('device_id', params.deviceId);
    if (params?.recordingId) qs.set('recording_id', params.recordingId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await authFetch(`${API_BASE}/v1/ecg/quality${suffix}`);
    if (!res.ok) throw new Error('Failed to check ECG quality');
    return res.json();
  },

  async analyzeHealth(payload: { recording_id?: string; device_id?: string }): Promise<HealthScreeningAnalysis> {
    const res = await authFetch(`${API_BASE}/v1/health/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Health analysis failed' }));
      throw new Error(err.detail || 'Health analysis failed');
    }
    return res.json();
  },

  async getHealthTrends(): Promise<HealthTrendsResponse> {
    const res = await authFetch(`${API_BASE}/v1/health/trends`);
    if (!res.ok) throw new Error('Failed to load health trends');
    return res.json();
  },

  async getHealthAlerts(): Promise<{
    unified_alerts: {
      id: string;
      kind: string;
      level: string;
      title: string;
      detail: string;
      timestamp: string;
      status: string;
    }[];
    live_quality: ECGQualityReport;
  }> {
    const res = await authFetch(`${API_BASE}/v1/health/alerts`);
    if (!res.ok) throw new Error('Failed to load unified health alerts');
    return res.json();
  },

  async getHealthReports(): Promise<DigitalHealthReport[]> {
    const res = await authFetch(`${API_BASE}/v1/health/reports`);
    if (!res.ok) throw new Error('Failed to load digital health reports');
    return res.json();
  },

  async downloadHealthReportPdf(reportId: string): Promise<Blob> {
    const res = await authFetch(`${API_BASE}/v1/health/reports/${encodeURIComponent(reportId)}/pdf`);
    if (!res.ok) throw new Error('Failed to export PDF report');
    return res.blob();
  },

  async getScreeningAnalytics(): Promise<ScreeningTimeAnalyticsResponse> {
    const res = await authFetch(`${API_BASE}/v1/screening/analytics`);
    if (!res.ok) throw new Error('Failed to load screening time analytics');
    return res.json();
  },

  // Universal Ecosystem APIs (/api/v1/*)
  async getPublicProducts(): Promise<ProductCatalogItem[]> {
    const res = await fetch(`${API_BASE}/v1/products`);
    if (!res.ok) throw new Error('Failed to load product catalog');
    return res.json();
  },

  async getFirmwareReleases(productId?: string): Promise<FirmwareReleaseInfo[]> {
    const qs = productId ? `?product_id=${encodeURIComponent(productId)}` : '';
    const res = await fetch(`${API_BASE}/v1/firmware/releases${qs}`);
    if (!res.ok) throw new Error('Failed to load firmware releases');
    return res.json();
  },

  async submitContactInquiry(payload: {
    name: string;
    email: string;
    subject: string;
    message: string;
  }): Promise<{ accepted: boolean; inquiry_id: string; received_at: string; note: string }> {
    const res = await fetch(`${API_BASE}/v1/support/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Contact submission failed' }));
      throw new Error(err.detail || 'Contact submission failed');
    }
    return res.json();
  },

  async getRegisteredDevices(): Promise<RegisteredDeviceRecord[]> {
    const res = await authFetch(`${API_BASE}/v1/devices`);
    if (!res.ok) throw new Error('Failed to load registered devices');
    return res.json();
  },

  async registerDevice(payload: {
    device_id: string;
    product_id?: string;
    nickname?: string;
    hardware_version?: string;
    firmware_version?: string;
  }): Promise<RegisteredDeviceRecord> {
    const res = await authFetch(`${API_BASE}/v1/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to register device' }));
      throw new Error(err.detail || 'Failed to register device');
    }
    return res.json();
  },

  async pairDevice(deviceId: string, transport: 'BLE' | 'WIFI' = 'BLE'): Promise<RegisteredDeviceRecord> {
    const res = await authFetch(`${API_BASE}/v1/devices/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId, transport }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to pair device' }));
      throw new Error(err.detail || 'Failed to pair device');
    }
    return res.json();
  },

  async unpairDevice(deviceId: string): Promise<RegisteredDeviceRecord> {
    const res = await authFetch(`${API_BASE}/v1/devices/${encodeURIComponent(deviceId)}/unpair`, {
      method: 'POST',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to unpair device' }));
      throw new Error(err.detail || 'Failed to unpair device');
    }
    return res.json();
  },

  async removeRegisteredDevice(deviceId: string): Promise<{ deleted: boolean; device_id: string }> {
    const res = await authFetch(`${API_BASE}/v1/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to remove device' }));
      throw new Error(err.detail || 'Failed to remove device');
    }
    return res.json();
  },

  async recordWifiProvisioning(payload: {
    device_id: string;
    ssid: string;
    channel?: string;
    provisioned?: boolean;
  }): Promise<RegisteredDeviceRecord> {
    const res = await authFetch(`${API_BASE}/v1/connectivity/wifi-provision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to save Wi-Fi provisioning status' }));
      throw new Error(err.detail || 'Failed to save Wi-Fi provisioning status');
    }
    return res.json();
  },

  async getAccountSettings(): Promise<AccountSettingsRecord> {
    const res = await authFetch(`${API_BASE}/v1/settings/account`);
    if (!res.ok) throw new Error('Failed to load account settings');
    return res.json();
  },

  async updateAccountSettings(payload: {
    display_name?: string;
    theme?: 'light' | 'dark';
    default_device_id?: string;
    notify_fall_alerts?: boolean;
    notify_quality_warnings?: boolean;
    notify_rhythm_alerts?: boolean;
    emergency_contact_note?: string;
  }): Promise<AccountSettingsRecord> {
    const res = await authFetch(`${API_BASE}/v1/settings/account`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Failed to update account settings' }));
      throw new Error(err.detail || 'Failed to update account settings');
    }
    return res.json();
  },

  async getAuditLogs(limit: number = 50): Promise<AuditLogEntry[]> {
    const res = await authFetch(`${API_BASE}/v1/users/audit-logs?limit=${limit}`);
    if (!res.ok) throw new Error('Failed to load audit logs');
    return res.json();
  },
};
