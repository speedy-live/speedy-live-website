# SPEEDY LIVE — Customer Website

This repository is for the public customer-facing application only.

## Current staging source
The existing React/Vite movement-tracking prototype was imported from the original repository's `main` branch into `staging-organization`. It includes:
- Browser-side face, body and hand tracking using MediaPipe.
- A procedural 3D avatar preview.
- A local photo selection/preview studio.
- A staging build workflow.

The prototype currently requests camera access only after the user starts the camera. It does not upload customer photos or record video.

## Not yet a finished customer platform
- Customer registration, email verification, login and account recovery UI are not yet integrated.
- No real AI photo animation or qualified inference engine is available.
- No private photo/audio upload and storage workflow is connected.
- Full-body animation, live calling, recording, playback and downloads are not implemented.
- Existing movement-tracking diagnostics are research/prototype UI and must be redesigned before a public customer launch.

## Strict separation
- No admin screens, admin credentials, provider configuration, signing keys, SMTP secrets, database files, model weights, or private customer media belong here.
- Customers must not be shown admin URLs, admin data or backend internals.
- The API must enforce customer authorization server-side; hiding controls in this website is not a security boundary.

## Build and deployment
React + Vite + TypeScript. Set only public frontend configuration such as `VITE_API_BASE_URL` at build time when API integration is ready. Cloudflare Pages is intended for the static customer frontend; Python inference is a separate backend service.

Use staging first. Do not connect this repository to production until customer workflows, authentication, API integration, privacy/security checks pass and the owner explicitly approves launch.
