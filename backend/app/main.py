from fastapi import FastAPI
import asyncio
import os
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from app.api.ws.stock_updates import router as ws_router
from app.api.routes import router as api_router
from app.services.crypto_market import crypto_market

app = FastAPI(
    title="ZPBOARD Crypto API",
    description="Crypto spot market, news and strategy research API",
    version="1.0.0"
)
app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=4)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # In production, replace with specific origins
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include routers
app.include_router(api_router, prefix="/api/v1")
app.include_router(ws_router, prefix="/ws")


@app.on_event("startup")
async def warm_crypto_caches():
    if os.environ.get("DISABLE_STARTUP_WARMUP") == "1":
        return
    async def _warm():
        await asyncio.gather(
            crypto_market.latest("BTCUSDT"),
            crypto_market.overview(),
            crypto_market.news(200),
            return_exceptions=True,
        )
    asyncio.create_task(_warm())


@app.get("/")
async def root():
    return {"message": "FinSense Board API is running"}

@app.get("/health")
async def health_check():
    return {"status": "healthy", "market": "CRYPTO", "commit": os.environ.get("RENDER_GIT_COMMIT", "local")[:12]}
