# SPEEDY LIVE — Customer Website

This repository is for the public customer-facing application only.

## Current staging source
- Customer registration, email verification, login and sign-out screens.
- Customer calls to the staging API using the public `VITE_API_BASE_URL` build setting.
- Private photo upload with explicit consent.
- Customer-owned photo gallery, authenticated image retrieval and deletion.
- Existing browser movement research prototype preserved as a separate tab/module.

## Important limits
- The customer portal is an early staging integration and requires the backend to be hosted and configured before account actions work.
- The API currently uses private local filesystem storage for staging only. Do not send real customer photos until durable private object storage, encryption, quotas, malware scanning and retention controls are deployed.
- No real AI photo animation or qualified inference engine is available.
- Full-body animation, live calling, recording, playback and downloads are not implemented.
- The movement research tab is not a customer animation feature.

## Strict separation
- No admin screens, admin credentials, provider configuration, signing keys, SMTP secrets, database files, model weights, or private customer media belong here.
- Customers must not be shown admin URLs, admin data or backend internals.
- The API must enforce customer authorization server-side; hiding controls in this website is not a security boundary.

## Build and deployment
React + Vite + TypeScript. Configure `VITE_API_BASE_URL` with the HTTPS staging API origin in the build environment. This is public configuration, not a secret. Do not add credentials to VITE_ variables.

Cloudflare Pages is intended for the static customer frontend; Python inference is a separate backend service. Use staging first. Do not connect this repository to production until customer workflows, authentication, durable media storage, API integration, privacy/security checks pass and the owner explicitly approves launch.

<!-- Staging deployment trigger: verify Cloudflare Pages Git integration after GitHub authorization was restored. -->
