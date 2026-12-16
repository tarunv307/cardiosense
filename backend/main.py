from __future__ import annotations

"""
CardioSense AI Backend Application Entrypoint.
FastAPI application configuring CORS, health check, API routes, and logging.
"""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
import os

from backend.api.caretakers import caretaker_router
from backend.api.ecosystem_v1 import ecosystem_v1_router
from backend.api.hardware import hardware_router
from backend.api.health_v1 import health_v1_router
from backend.api.routes import router
from backend.api.stream import stream_router
from backend.core.config import get_settings

app = FastAPI(
    title="CardioSense AI — Real-Time Cardiac & Fall Monitoring API",
    description="Real-time ESP32-C3 + AD8232 + MPU6050 cardiovascular & fall screening platform with Firebase RTDB sync.",
    version="3.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc"
)

# Enable CORS for local Vite development and deployment
raw_origins = os.getenv("ALLOWED_ORIGINS", "*").strip()
allow_origins = [o.strip() for o in raw_origins.split(",") if o.strip()] if raw_origins != "*" else ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)
app.include_router(stream_router)
app.include_router(hardware_router)
app.include_router(caretaker_router)
app.include_router(health_v1_router)
app.include_router(ecosystem_v1_router)


@app.get("/api/health")
def health_check():
    settings = get_settings()
    return {
        "status": "healthy",
        "service": "CardioSense AI API",
        "version": "3.0.0",
        "mode": "HARDWARE_LIVE",
        "demo_mode_enabled": settings.enable_demo_mode,
        "firebase_configured": bool(settings.firebase_database_url),
    }


# Mount frontend dist and serve Single-Page Application (SPA) if built
dist_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "frontend", "dist")
if os.path.exists(dist_dir):
    dist_real = os.path.realpath(dist_dir)
    assets_dir = os.path.join(dist_dir, "assets")
    if os.path.exists(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        requested = full_path.lstrip("/")
        if requested:
            target_file = os.path.realpath(os.path.join(dist_real, requested))
            if (target_file == dist_real or target_file.startswith(dist_real + os.sep)) and os.path.isfile(target_file):
                if requested == "manifest.webmanifest":
                    return FileResponse(
                        target_file,
                        media_type="application/manifest+json",
                        headers={"Cache-Control": "no-cache"},
                    )
                if requested == "sw.js":
                    return FileResponse(
                        target_file,
                        media_type="application/javascript",
                        headers={
                            "Cache-Control": "no-cache, no-store, must-revalidate",
                            "Service-Worker-Allowed": "/",
                        },
                    )
                if requested == "offline.html":
                    return FileResponse(
                        target_file,
                        media_type="text/html",
                        headers={"Cache-Control": "no-cache"},
                    )
                if requested == "sitemap.xml":
                    return FileResponse(
                        target_file,
                        media_type="application/xml",
                        headers={"Cache-Control": "no-cache"},
                    )
                if requested == "robots.txt":
                    return FileResponse(
                        target_file,
                        media_type="text/plain",
                        headers={"Cache-Control": "no-cache"},
                    )
                return FileResponse(target_file)

        return FileResponse(
            os.path.join(dist_real, "index.html"),
            media_type="text/html",
            headers={"Cache-Control": "no-cache"},
        )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=True)

