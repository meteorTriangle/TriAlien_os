GO            ?= go
NPM           ?= npm
BIN_DIR       ?= bin
CMDS          := $(notdir $(patsubst %/,%,$(wildcard cmd/*/)))
BUILD_FLAGS   := -trimpath
VERSION       ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
COMMIT        ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo unknown)
LDFLAGS       := -s -w -X webos/internal/version.Version=$(VERSION) -X webos/internal/version.Commit=$(COMMIT)
DIST_DIR      ?= dist
PROTO_FILES   := $(shell find proto -name '*.proto' 2>/dev/null)

# 純 Go 建置，確保可交叉編譯（RPi4 arm64 / x86_64）。
export CGO_ENABLED := 0

# $(1)=GOOS $(2)=GOARCH
define cross_build
	@mkdir -p $(BIN_DIR)/$(1)-$(2)
	@set -e; for c in $(CMDS); do \
		echo "GOOS=$(1) GOARCH=$(2) $(GO) build ./cmd/$$c"; \
		GOOS=$(1) GOARCH=$(2) $(GO) build $(BUILD_FLAGS) -ldflags '$(LDFLAGS)' \
			-o $(BIN_DIR)/$(1)-$(2)/$$c ./cmd/$$c; \
	done
endef

.PHONY: all build build-manager build-amd64 build-arm64 build-all validate-manifests vet test test-race proto web web-test release clean

all: build

## build: 以本機平台建置所有 cmd/* 到 bin/
build:
	@mkdir -p $(BIN_DIR)
	@set -e; for c in $(CMDS); do \
		echo "$(GO) build ./cmd/$$c"; \
		$(GO) build $(BUILD_FLAGS) -ldflags '$(LDFLAGS)' -o $(BIN_DIR)/$$c ./cmd/$$c; \
	done

## build-manager: 只建置 service-manager 到 bin/
build-manager:
	@mkdir -p $(BIN_DIR)
	$(GO) build $(BUILD_FLAGS) -ldflags '$(LDFLAGS)' -o $(BIN_DIR)/service-manager ./cmd/service-manager

## validate-manifests: 驗證 services/*/service.yaml（schema、路徑規則、依賴循環）
validate-manifests:
	$(GO) run ./cmd/service-manager validate

## build-amd64: 交叉編譯 linux/amd64 到 bin/linux-amd64/
build-amd64:
	$(call cross_build,linux,amd64)

## build-arm64: 交叉編譯 linux/arm64（RPi4）到 bin/linux-arm64/
build-arm64:
	$(call cross_build,linux,arm64)

## build-all: 同時建置 amd64 與 arm64
build-all: build-amd64 build-arm64

vet:
	$(GO) vet ./...

## test: go vet + 全部單元測試
test: vet
	$(GO) test -count=1 ./...

## test-race: 啟用 race detector（需要 cgo / gcc）
test-race:
	CGO_ENABLED=1 $(GO) test -race -count=1 ./...

## proto: 以 buf 產生 gRPC 程式碼（尚無 .proto 時略過）
proto:
ifeq ($(strip $(PROTO_FILES)),)
	@echo "proto: no .proto files under proto/, skipping"
else
	@command -v buf >/dev/null 2>&1 || { echo "proto: buf is not installed" >&2; exit 1; }
	buf lint
	buf generate
endif

## web: 建置前端到 web/dist（需要 Node.js；輸出與平台無關，amd64／arm64 共用）
web:
	cd web && $(NPM) ci && $(NPM) run build

## web-test: 前端型別檢查 + 單元測試（vitest）
web-test:
	cd web && $(NPM) ci && $(NPM) run typecheck && $(NPM) test

## release: 產生 $(DIST_DIR)/webos-<VERSION>-linux-{amd64,arm64}.tar.gz 與 SHA256SUMS（需要乾淨的 tag 或指定 VERSION=vX.Y.Z）
release: build-all web
	@rm -rf $(DIST_DIR) && mkdir -p $(DIST_DIR)
	@set -e; for arch in amd64 arm64; do \
		name=webos-$(VERSION)-linux-$$arch; \
		stage=$(DIST_DIR)/$$name; \
		mkdir -p $$stage; \
		cp -r $(BIN_DIR)/linux-$$arch $$stage/bin; \
		mkdir -p $$stage/web; cp -r services $$stage/; cp -r web/dist $$stage/web/dist; \
		mkdir -p $$stage/docs $$stage/scripts; \
		cp -r docs/DEPLOY.md docs/SERVICES.md docs/GIT_API.md docs/LICENSES.md docs/config.example.yaml $$stage/docs/; \
		cp scripts/backup.sh scripts/restore.sh $$stage/scripts/; \
		cp README.md CHANGELOG.md LICENSE $$stage/; \
		tar -C $(DIST_DIR) -czf $(DIST_DIR)/$$name.tar.gz $$name; \
		rm -rf $$stage; \
	done
	cd $(DIST_DIR) && sha256sum *.tar.gz > SHA256SUMS
	@echo "release $(VERSION): $(DIST_DIR)/"; ls -lh $(DIST_DIR)

clean:
	rm -rf $(BIN_DIR) web/dist $(DIST_DIR)
