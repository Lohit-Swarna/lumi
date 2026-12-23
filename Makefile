.PHONY: setup dev test test-api test-web test-integration build up smoke down logs sbom

setup:            ## local dev: Python venv + all JS apps + Chromium
	python3 -m venv .venv && .venv/bin/pip install -e "services/api[stt,dev]" && .venv/bin/playwright install chromium
	for a in website dashboard extension; do (cd apps/$$a && npm install); done

dev:              ## API on :8000 with stand-in models + dashboard dev server on :5173
	cd services/api && MA_LLM_BACKEND=$${MA_LLM_BACKEND:-fake} MA_STT_BACKEND=$${MA_STT_BACKEND:-fake} MA_TTS_BACKEND=$${MA_TTS_BACKEND:-fake} \
	  ../../.venv/bin/uvicorn app.main:app --reload --port 8000 & cd apps/dashboard && npm run dev

test: test-api test-web   ## every unit and API test

test-api:
	cd services/api && ../../.venv/bin/python -m pytest -q

test-web:
	for a in website dashboard extension; do (cd apps/$$a && npm test) || exit 1; done
	cd apps/desktop/src-tauri && cargo test

test-integration: ## needs a running stack on :8000 (make smoke)
	node tests/integration/extension-protocol.mjs http://127.0.0.1:8000
	node tests/integration/dashboard-pages.mjs http://127.0.0.1:8000

build:            ## production builds of the web apps and the extension zip
	for a in website dashboard extension; do (cd apps/$$a && npm run build) || exit 1; done

up:               ## full stack with real models
	docker compose up -d --build

smoke:            ## full stack with stand-in models (no downloads)
	docker compose -f docker-compose.yml -f infrastructure/docker/smoke.yml up -d --build --wait app website postgres valkey searxng

down:
	docker compose down

logs:
	docker compose logs -f app

sbom:             ## regenerate docs/licensing/sbom
	for a in website dashboard extension desktop; do (cd apps/$$a && npx -y @cyclonedx/cyclonedx-npm --omit dev --output-file ../../docs/licensing/sbom/$$a-npm.cdx.json); done
