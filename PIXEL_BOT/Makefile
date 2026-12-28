.DEFAULT_GOAL := start
.PHONY: install start clean fclean

PYTHON ?= python3
VENV ?= .venv
VENV_PYTHON := $(VENV)/bin/python
REQUIREMENTS_STAMP := $(VENV)/.requirements-installed

start: install
	$(VENV_PYTHON) -m bot.main

install: $(REQUIREMENTS_STAMP)

$(VENV_PYTHON):
	$(PYTHON) -m venv $(VENV)

$(REQUIREMENTS_STAMP): requirements.txt $(VENV_PYTHON)
	$(VENV_PYTHON) -m pip install -r requirements.txt
	touch $@

clean:
	rm -rf $(VENV)

fclean: clean
	rm -rf .pytest_cache .mypy_cache .ruff_cache data/subject_cache
	rm -f data/student_activity.log data/command_history.log storage/data.json
	find . -type d -name __pycache__ -prune -exec rm -rf {} +
	find . -maxdepth 1 -type f -name '.env*' ! -name '.env.example' -delete
	find . -maxdepth 1 -type f -name '*service-account*.json' -delete
