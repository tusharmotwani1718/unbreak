1. Scaffold: Next.js + bun + shadcn, Supabase schema and auth, Docker Compose with Toxiproxy in front of the app.
2. Basic exam, online only: admin creates an exam; student starts an attempt with a server-owned timer and answers.
3. Local-first answers: IndexedDB answers and events, the sequenced sync queue, idempotent server acks.
4. Offline app shell: service worker, so refreshing while offline still works.
5. Network monitor: pings, metrics, thresholds, the mode state machine, the status badge and a debug panel.
6. Behaviour per mode: sync cadence and batching, ping intervals, offline backoff, recovery flush.
7. Lobby, encryption and key release, including the late-arrival and partial-download cases.
8. Prediction and cautious prefetch.
9. Media: low-res in the lobby, high-res upgrades.
10. Proof: Toxiproxy scenarios, examiner dashboard, checkpoints.