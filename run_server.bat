@echo off
echo Starting Customer Retention Backend...

set "BASE_DIR=%~dp0"
set "PYTHONPATH=%BASE_DIR%venv\Lib\site-packages"

if not exist "%BASE_DIR%certs\cert.pem" (
    echo TLS certificate not found at %BASE_DIR%certs\cert.pem
    exit /b 1
)

if not exist "%BASE_DIR%certs\key.pem" (
    echo TLS private key not found at %BASE_DIR%certs\key.pem
    exit /b 1
)

echo Using virtual environment at %BASE_DIR%venv
echo Starting HTTPS server on port 8000
"%BASE_DIR%venv\Scripts\python.exe" main.py


