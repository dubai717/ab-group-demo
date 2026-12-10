# Private document scanner for AB Group staging

The worker uses Dockerfile.scanner-staging. It runs ClamAV inside the container, verifies the stored file checksum and processes the existing scan queue. It requires the pinned Supabase staging project and a separate, nonadministrative login with the existing ab_scanner role. The web service and its configuration do not change.

Create a Docker background worker on Render using the reviewed scanner branch, with automatic deployments disabled. Configure the staging scanner login through the secret store with SCANNER_DATABASE_URL. Provide the existing staging values for SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY and DATA_ENCRYPTION_KEY through the same secret store. Keep them on the worker. Do not reuse the application or migration database credential for scanning.

Verify one batch and check the document's verdict and service audit event. Failed scans remain pending and are retried. The worker refreshes ClamAV signatures before scanning and sends no documents to a remote scanning service. If the trial is discontinued, suspend the worker and disable its dedicated database login.
