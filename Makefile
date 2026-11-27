PORT ?= 4321
URL  := http://127.0.0.1:$(PORT)

.PHONY: run build web clean

run: .env build
	-@fuser -k $(PORT)/tcp 2>/dev/null; true
	@PORT=$(PORT) cargo run --release & \
	  until curl -s $(URL)/api/hello >/dev/null; do sleep 0.2; done; \
	  chromium --new-tab $(URL) >/dev/null 2>&1 & \
	  wait

build: web
	cargo build --release

web:
	cd web && npm install --silent && npm run build

clean:
	cargo clean
	rm -rf web/dist web/node_modules

.env:
	@cp .env.example .env
	@echo "Created .env — set VITE_SPOTIFY_CLIENT_ID in it, then re-run make run" && exit 1
