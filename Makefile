.PHONY: setup dev test test-fast web up down logs

setup:            ## local dev install (Python venv + web deps + Chromium)
	python3 -m venv .venv && .venv/bin/pip install -e "backend[stt,dev]" && .venv/bin/playwright install chromium
	cd frontend && npm install

dev:              ## API on :8000 (demo mode, no models needed) + web on :5173
	cd backend && MA_LLM_BACKEND=$${MA_LLM_BACKEND:-fake} MA_STT_BACKEND=$${MA_STT_BACKEND:-fake} MA_TTS_BACKEND=$${MA_TTS_BACKEND:-fake} \
	  ../.venv/bin/uvicorn app.main:app --reload --port 8000 & cd frontend && npm run dev

test:             ## all backend tests, including the real-browser end-to-end tests
	cd backend && ../.venv/bin/python -m pytest -q

test-fast:        ## skip the browser tests
	cd backend && ../.venv/bin/python -m pytest -q -m "not browser"

web:              ## production build of the dashboard
	cd frontend && npm run build

up:               ## run the full stack in Docker
	docker compose up -d --build

down:
	docker compose down

logs:
	docker compose logs -f app
