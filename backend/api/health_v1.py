from __future__ import annotations

"""
PS-01 AI HealthBox REST API Routes (/api/v1/*):
  - /api/v1/screening/start
  - /api/v1/screening/stop
  - /api/v1/ecg/live
  - /api/v1/ecg/quality
  - /api/v1/health/bpm
  - /api/v1/health/trends
  - /api/v1/health/analyze
  - /api/v1/health/alerts
  - /api/v1/health/reports (+ /{report_id}/pdf)
  - /api/v1/screening/analytics
"""

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from backend.core.auth import AuthenticatedUser, get_current_user
from backend.core.schemas import (
    DigitalHealthReport,
    ECGQualityReport,
    HealthAnalyzeRequest,
    HealthScreeningAnalysis,
    HealthTrendsResponse,
    LiveBPMResponse,
    ScreeningSessionRecord,
    ScreeningStartRequest,
    ScreeningStopRequest,
    ScreeningTimeAnalyticsResponse,
)
from backend.services.health_screening_service import health_screening_service

health_v1_router = APIRouter(prefix="/api/v1")


@health_v1_router.post("/screening/start", response_model=ScreeningSessionRecord)
def start_screening(
    payload: ScreeningStartRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return health_screening_service.start_screening_session(user.uid, payload, user_token=user.id_token)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@health_v1_router.post("/screening/stop")
def stop_screening(
    payload: ScreeningStopRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return health_screening_service.stop_screening_session(user.uid, payload, user_token=user.id_token)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@health_v1_router.get("/ecg/live")
def get_live_ecg_snapshot(
    device_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return health_screening_service.get_live_ecg(user.uid, device_id=device_id, user_token=user.id_token)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@health_v1_router.get("/ecg/quality", response_model=ECGQualityReport)
def get_ecg_quality(
    device_id: Optional[str] = Query(None),
    recording_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return health_screening_service.assess_ecg_quality(
            user.uid,
            device_id=device_id,
            recording_id=recording_id,
            user_token=user.id_token,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@health_v1_router.get("/health/bpm", response_model=LiveBPMResponse)
def get_health_bpm(
    device_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return health_screening_service.get_live_bpm(user.uid, device_id=device_id, user_token=user.id_token)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@health_v1_router.get("/health/trends", response_model=HealthTrendsResponse)
def get_health_trends(user: AuthenticatedUser = Depends(get_current_user)):
    return health_screening_service.get_health_trends(user.uid, user_token=user.id_token)


@health_v1_router.post("/health/analyze", response_model=HealthScreeningAnalysis)
def analyze_health(
    payload: HealthAnalyzeRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return health_screening_service.analyze_health(user.uid, payload, user_token=user.id_token)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@health_v1_router.get("/health/alerts")
def get_health_alerts(user: AuthenticatedUser = Depends(get_current_user)):
    return health_screening_service.get_unified_alerts(user.uid, user_token=user.id_token)


@health_v1_router.get("/health/reports", response_model=List[DigitalHealthReport])
def list_health_reports(user: AuthenticatedUser = Depends(get_current_user)):
    return health_screening_service.list_reports(user.uid, user_token=user.id_token)


@health_v1_router.get("/health/reports/{report_id}/pdf")
def download_health_report_pdf(
    report_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    pdf_bytes = health_screening_service.get_report_pdf(user.uid, report_id, user_token=user.id_token)
    if pdf_bytes is None:
        raise HTTPException(status_code=404, detail="Health report not found")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="cardiosense_report_{report_id}.pdf"',
            "Cache-Control": "no-store",
        },
    )


@health_v1_router.get("/screening/analytics", response_model=ScreeningTimeAnalyticsResponse)
def get_screening_analytics(user: AuthenticatedUser = Depends(get_current_user)):
    return health_screening_service.get_screening_analytics(user.uid, user_token=user.id_token)
