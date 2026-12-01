# SPEEDY LIVE — Customer Website

This repository contains only the public customer-facing application. Its active development branch is `staging-organization`.

## Implemented customer workflows
- Registration, email verification, login and sign-out against the authenticated staging API.
- Private photo upload, local preview, camera preview/capture, saved-photo gallery and deletion.
- Separate explicit consent for photo storage and identity preparation.
- Customer-owned identity registration and deletion.
- Processing request form with five product modes, enabled only when the API reports that a real mode is qualified.
- Processing job history, automatic status refresh, cancellation and completed-result download.
- The existing movement research visualizer remains a separate prototype; it is not the identity-swap engine.

## Important limits
- No production-trained, independently qualified AI transformation model is currently installed. The processing form therefore remains disabled until the API confirms qualified model modes.
- The photo studio camera is a local camera preview/capture, not a transformed video stream.
- Call invitation/signaling foundations exist in the API, but peer-to-peer media transport, transformed video calling, recording and playback are not complete.
- Staging storage and email configuration must be verified in the actual Cloudflare environment before real customer media is accepted.
- Model training requires separately consented and commercially licensed data plus controlled GPU compute. Customer uploads are not used for training.

## Strict separation
- No admin screens, admin credentials, provider configuration, signing keys, SMTP secrets, database files, model weights or private customer media belong here.
- Customers must not be shown admin URLs, admin data or backend internals.
- The API must enforce customer authorization server-side; hiding controls in this website is not a security boundary.

## Build and deployment
React + Vite + TypeScript. Configure `VITE_API_BASE_URL` with the HTTPS staging API origin in the build environment. This is public configuration, not a secret. Never put credentials in VITE_ variables.

Cloudflare Pages hosts the static customer frontend; the privately operated GPU inference service is a separate backend. The customer site is developed on `staging-organization`; do not switch this repository to `main` for this work. No deployment or production launch is implied by a successful frontend build.
