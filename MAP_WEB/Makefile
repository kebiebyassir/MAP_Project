.DEFAULT_GOAL := start
.PHONY: install start build preview lint clean fclean reinstall

start: install
	npm run dev

build: install
	npm run build

preview: build
	npm run preview

lint: install
	npm run lint

clean:
	rm -rf node_modules dist .firebase .env

fclean: clean
	rm -rf coverage .vite .eslintcache

reinstall: clean
	$(MAKE) install

install: node_modules/.package-lock.json

node_modules/.package-lock.json: package.json package-lock.json
	npm ci
