.DEFAULT_GOAL := help
SHELL := /bin/bash

.PHONY: help
help: ## Show this help
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| sort | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

node_modules:
	npm ci

.PHONY: verify
verify: node_modules ## Format, lint, types, boundaries, tests, build and package checks
	npm run verify

.PHONY: test
test: node_modules ## Tests only
	npm test

.PHONY: fmt
fmt: node_modules ## Apply formatting
	npm run format
