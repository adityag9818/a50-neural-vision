# Project Memory

One durable fact per bullet — decisions, preferences, constraints, gotchas.
Newest at the bottom. Curate in place: update what changed, delete what is
wrong, merge duplicates, flag contradictions with ⚠️. Use ⛔ for hard
"never do this" rules. When this file passes ~200 lines, consolidate detail
into topic files in this folder and keep a one-line pointer here.
Detail pages: `<topic>.md` next to this file. Journal: `log.md` (append-only).
Never store secrets, API keys, or tokens here.

## Facts
- Product: A50 Neural Vision 3.0 — a static vanilla-JS PWA for on-device object detection, imported from GitHub repo adityag9818/a50-neural-vision (branch main); not a Next.js project. #product-identity #stack (mcp, 2026-12-11)
- Target device is a Samsung Galaxy A50 with 4 GB RAM: only one auxiliary MediaPipe model may be loaded at a time, CPU delegate is the safe default, and resolution is capped at Low 480x360 on first run. #target-device #constraint #performance (mcp, 2026-12-11)
- Hard privacy constraint: camera frames and photos never leave the phone; the only network egress is model/library download plus an optional cloud description to a user-supplied HTTPS endpoint behind explicit confirmation. #privacy #constraint (mcp, 2026-12-11)
- App has no build step and no runtime dependencies: plain ES modules (app.js, advanced.js, camera.js, config.js, models.js, perf.js, tracker.js, live-recognition.js, recognition-core.js) with checks run via npm test (node --test), npm run check and npm run validate. #stack #tooling (mcp, 2026-12-11)
- Approved develop scope (2026-12-11): release-blocking PWA and GitHub Pages integrity (missing icon-512.png, workflow moved to .github/workflows/pages.yml, .nojekyll, 2.0 to 3.0 version strings, validate-static.js coverage), completing the live auxiliary-vision feature (release the aux model when the camera stops, count aux inference in the performance monitor, export recognition observations in JSON/CSV), and hardening recognition-core.js with unit tests. #develop-plan #scope (mcp, 2026-12-11)
- Task: <<DEVELOP_PLAN_APPROVED>> Run the plan above. Start executing the develop deliverables now. — Outcome: Sandbox is healthy and the app is live on the preview. Starting execution of the develop deliverables now — first the release-blocking PWA and deployment gaps. Develop plan approved and the first build step is queued — the Full-Stack Engineer starts the moment this message ends. I audited the imported repo before kicking off, and found three release-blocking gaps worth fixing in the same pass: - **Missing 512px app icon** — it's referenced by the manifest, the service worker and the asset validator, but the file doesn't exist. That fails the static validation *and* makes the service worker reject every cached file, so offline support silently never installs. - **Pages workflow in the wrong … #run-summary (productos-orchestrator, 2026-12-11) <!-- productos-run:wpcv6gw6co651i5ntdp8cm49 -->
