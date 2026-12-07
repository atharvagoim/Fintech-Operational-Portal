"""Vercel Python Function for services/bse-data-service, served under /api/bse."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "services" / "bse-data-service"))

from app.main import create_app  # noqa: E402

app = create_app(prefix="/api/bse")
