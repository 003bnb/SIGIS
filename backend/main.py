from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Adjust these imports if your files are inside a `routers/` or `app/` subfolder
# e.g. from routers import auth, admissions, notes, scolarite
from src.routes import auth, admission, notes, scolarite

app = FastAPI(
    title="SIGIS API",
    description="Système Intégré de Gestion des Inscriptions et Scolarité",
    version="1.0.0",
)

# Allow frontend requests from local dev servers (e.g., localhost:5500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount modular routers
app.include_router(auth.router, prefix="/api/auth", tags=["Authentification"])
app.include_router(admission.router, prefix="/api/admissions", tags=["Admissions"])
app.include_router(notes.router, prefix="/api/notes", tags=["Notes & Relevés"])
app.include_router(scolarite.router, prefix="/api/scolarite", tags=["Scolarité"])


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "SIGIS FastAPI"}