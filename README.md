# fuchsclan web template

Local development workspace for a reusable React frontend and Express API.

## Requirements

- Node.js 22+ and npm, or Docker with Compose

## Run with Node

```sh
cp .env.example .env
npm install
npm run dev
```

Open <http://localhost:5173>. The API health endpoint is available at <http://localhost:3000/api/health>.

## Run with Docker

```sh
cp .env.example .env
docker compose up --build
```

Source files are mounted into the container, so both services reload as files change.

## Commands

- `npm run dev` — start frontend and backend with reload
- `npm run typecheck` — type-check both workspaces
- `npm run build` — create production builds
- `npm run git:start -- <type> <description>` — update the base and create a change branch
- `npm run git:check` — type-check and build the change
- `npm run git:commit -- "<message>" <files...>` — stage explicit files and commit

Run `npm run git:install-hooks` once after cloning to enable the tracked Git checks. See [Git change workflow](docs/git-governance.md) for the required branch and commit conventions.

Environment variables are documented in `.env.example`. Keep local `.env` files out of version control.

## Production

The production image serves the built website and API from one origin on port 80, with uploaded media in a persistent volume. See [the Proxmox VM deployment runbook](docs/production-deployment.md).

## Backup and restore

All website data (bookings, prices, the gallery and the private original photos) lives in the `media_data` volume on the production VM. Two scripts back it up and restore it; run them as root on the VM.

- `scripts/backup-data.sh` writes a dated archive to `/var/backups/casa-baia` while the site stays online. It deletes archives older than 14 days and copies each new one off the VM to `OFFSITE_DIR` (a mounted NAS share) and/or `RCLONE_REMOTE`. If a run fails, for example because the disk is full, it mails the error to `BOOKING_ADMIN_EMAIL` (or `ALERT_EMAIL`) through SMTP2GO. Run it nightly from cron:

  ```cron
  30 3 * * * COMPOSE_DIR=/opt/fuchsclan OFFSITE_DIR=/mnt/nas/casa-baia /opt/fuchsclan/scripts/backup-data.sh >> /var/log/casa-baia-backup.log 2>&1
  ```

- `scripts/restore-data.sh <archive> --yes` saves the current data as a `casa-baia-before-restore-*` archive, then replaces it with the chosen backup and restarts the site.

Setup, settings and the restore steps are in [the deployment runbook](docs/production-deployment.md#backup).

## Automated artifacts

The `Build and publish artifacts` GitHub Actions workflow type-checks and builds every pull request and push to `main`. Every run uploads a 30-day application archive with a SHA-256 checksum. Pushes to `main` also publish multi-architecture (`amd64` and `arm64`) container images to `ghcr.io/<owner>/<repository>`.

To create a versioned container image and GitHub Release, push a semantic version tag:

```sh
git tag v1.0.0
git push origin v1.0.0
```

The tag publishes `1.0.0`, `1.0`, `sha-<commit>`, and `latest` container tags, then attaches the application archive and checksum to the GitHub Release. The workflow uses the repository-provided `GITHUB_TOKEN`; no custom secret is required. Repository Actions settings must allow read and write workflow permissions for package and release publication.

## Image management

Open **Inhalte verwalten**, enter the administration key configured in `ADMIN_TOKEN`, and select **Bilder** to upload, rename, reorder, place, or delete images. New uploads are shown in the public gallery by default and can be changed to **Nur Bibliothek** to keep them off the website without deleting them.

The API accepts JPEG, PNG, WebP, and GIF files up to 10 MB. Image files and their metadata persist under `MEDIA_DATA_DIR` (`data/media` by default); mount or back up that directory in production.

Uploaded originals are never served. They are kept in `originals/`, next to the public `files/` folder that `/uploads` serves. The site only gets WebP copies at 1600 px and 800 px wide. These copies have the EXIF data (camera, GPS) removed, a copyright note in their metadata, and a `casa-baia-sant-anna.com` watermark (`apps/api/assets/watermark.svg`, outlined text, so no fonts are needed). In the 1600 px copy the watermark sits at the bottom right; in the 800 px thumbnail it sits at the bottom right of the centred 4:3 crop the gallery grid shows, so it is visible in the grid too. After changing it, bump `WATERMARK_VERSION` in `apps/api/src/lib/imageProtection.ts`: existing copies are then re-rendered from the originals under new filenames. Images uploaded before this existed are converted automatically at startup and after a migration import.

The photos bundled with the website in `apps/web/src/assets` carry the same watermark. The hero photo `frontimage.jpg` is resized to at most 2400 px but has no watermark. Add the watermark to new bundled photos before committing them.

## Booking management

Open **Inhalte verwalten** and enter the administration key configured in `ADMIN_TOKEN` to create, view, edit, confirm, or delete bookings. Generate a strong production key, for example with `openssl rand -hex 32`, and provide it through the deployment environment rather than committing it to Git.
