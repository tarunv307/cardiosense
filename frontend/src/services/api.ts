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
};
