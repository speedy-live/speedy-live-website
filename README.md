# SPEEDY LIVE — Customer Website

This repository is reserved for the public customer-facing website only.

## Customer-facing responsibilities
- Customer registration, email verification, sign-in and account recovery.
- Private customer workspace and photo studio.
- Portrait and full-body animation workflows, once the approved engine is available.
- Live calling and recording interfaces, once their backend services are implemented.
- Clear consent and privacy controls for uploaded media.

## Strict separation
- Do not put admin screens, admin credentials, provider configuration, signing keys, SMTP secrets, database files, model weights, or private customer media in this repository.
- Customers must never receive admin URLs, admin data, or backend internals.
- The API must enforce customer authorization server-side; hiding controls in this website is not a security boundary.

## Current source status
The existing development prototype is in the original repository on branch `ai-backend-foundation`. It includes browser motion-tracking/research panels and a local-only photo preview. It is not yet a complete customer application and does not perform real AI photo animation, live calling, or recording. Those research panels must not be exposed as customer functionality without review.

## Build target
React + Vite + TypeScript. Cloudflare Pages is intended for the static customer frontend. The backend is a separate service.

## Deployment policy
Use staging first. Do not connect this repository to production until the customer app, authentication, API integration, privacy and security checks pass and the owner explicitly approves launch.
