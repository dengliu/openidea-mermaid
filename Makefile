.PHONY: build wasm web test test-rust test-web e2e check clean

WASM_OUT := dist/plugin.wasm
WASM_TARGET := wasm32-wasip2

build: wasm web

wasm:
	mkdir -p dist
	cargo build --release --target $(WASM_TARGET)
	cp target/$(WASM_TARGET)/release/openidea_plugin_dengliu_mermaid.wasm $(WASM_OUT)

web:
	cd web-src && pnpm install --frozen-lockfile && pnpm build

test: test-rust test-web

test-rust:
	cargo test

test-web:
	cd web-src && pnpm test

e2e: web
	cd web-src && pnpm e2e

check: build
	openidea-plugin check .

clean:
	rm -rf target dist web web-src/test-results web-src/playwright-report
