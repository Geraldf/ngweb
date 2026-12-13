# Production deployment on an existing Proxmox VM

The production package runs the React site and API in one unprivileged Docker container. Uploaded media is stored in a named Docker volume and survives container replacement.

## VM baseline

- Debian 12 or Ubuntu 24.04 VM on the chosen Proxmox node
- 2 vCPU, 2 GB RAM, and at least 10 GB free disk
- Docker Engine with the Compose plugin
- A static DHCP lease or static private IP
- SSH key access for the deployer

The VM firewall should allow SSH only from the administration network and TCP port 80 only from the private network or reverse proxy. Do not expose the Docker API.

## First deployment

Copy or clone this repository to `/opt/fuchsclan`, then run:

```sh
cd /opt/fuchsclan
cp .env.production.example .env.production
# Set CLIENT_ORIGIN, ADMIN_TOKEN and the SMTP2GO mail settings.
docker compose --env-file .env.production -f compose.production.yaml up -d
docker compose -f compose.production.yaml ps
curl --fail http://127.0.0.1/api/health
```

Open `http://VM_PRIVATE_IP/` from the private network. If a reverse proxy provides HTTPS, set `BIND_ADDRESS` to the VM address reachable by that proxy, set `CLIENT_ORIGIN` to the HTTPS URL, and forward to port 80.

`.env.production` holds the admin token and the mail API key. It exists only on the server: Git ignores it, so never add it to the repository.

### One-time step: servers set up before `.env.production` was ignored

Older checkouts still track `.env.production`, so the first `git pull` after the change would delete it, or refuse with "Your local changes ... would be overwritten". Save the file, pull, and put it back:

```sh
cd /opt/fuchsclan
cp .env.production /root/env.production.server
git checkout -- .env.production
git pull
cp /root/env.production.server .env.production
chmod 600 .env.production
git status   # .env.production must no longer be listed
```

If `git pull` also names `compose.production.yaml` or `Dockerfile`, check the changes with `git diff` and reset them with `git checkout -- <file>` before pulling; the repository versions are the ones to use.

## Updates and rollback

Before a manual update, run `scripts/backup-data.sh` (see [Backup](#backup)). Then pull the new image and recreate the container. Always pass `--env-file .env.production`: without it Compose ignores the file, and settings such as `CLIENT_ORIGIN` or the mail key fall back to their defaults.

```sh
docker compose --env-file .env.production -f compose.production.yaml pull
docker compose --env-file .env.production -f compose.production.yaml up -d
curl --fail http://127.0.0.1/api/health
```

Keep the image tag at `ghcr.io/geraldf/ngweb:latest`. After each merge, CI bumps the version and builds the release image, which is tagged `latest` and the version number (for example `0.1.48`). The `:main` image is built from the merge commit before that bump. It has the same code but still reports the previous version in the site footer.

To update automatically, a cron job can pull and recreate the container every 15 minutes:

```cron
*/15 * * * * cd /opt/fuchsclan && /usr/bin/docker compose --env-file .env.production -f compose.production.yaml pull website && /usr/bin/docker compose --env-file .env.production -f compose.production.yaml up -d website >> /tmp/fuchsclan-cron.log 2>&1
```

To pin a release instead, set the image to a version tag such as `ghcr.io/geraldf/ngweb:0.1.48`.

To roll back, check out the previously deployed revision and run the same Compose command. The named media volume is retained. Do not run `docker compose down --volumes` unless permanent media deletion is intended.

## Booking emails

Booking requests send a confirmation to the guest and a notification to `BOOKING_ADMIN_EMAIL` through SMTP2GO. Set these in `.env.production`:

- `SMTP2GO_API_KEY`: the SMTP2GO API key (starts with `api-`)
- `BOOKING_CONFIRMATION_FROM`: the sender address; its domain must be a verified sender in SMTP2GO
- `BOOKING_ADMIN_EMAIL`: who receives new requests (default `info@casa-baia-sant-anna.com`)

Without them, requests are still saved but no email is sent; the API logs a warning at startup. Check delivery with:

```sh
docker compose -f compose.production.yaml logs website | grep -i email
```

## Backup

All website data lives in the `media_data` Docker volume (`/app/data/media` in the container): bookings, prices, the gallery index, the public image copies and the private, unwatermarked originals. `scripts/backup-data.sh` packs the volume into a dated archive while the site stays online, checks the archive, and deletes archives older than `KEEP_DAYS` days.

Keep at least one copy off the VM. Set one or both of:

- `OFFSITE_DIR`: a mounted directory on other hardware, for example an NFS or SMB share of the NAS
- `RCLONE_REMOTE`: an [rclone](https://rclone.org) target, for example `nas:casa-baia-backup` or a cloud storage (requires rclone on the VM, configured for root)

Run it once by hand as root to check the settings:

```sh
cd /opt/fuchsclan
git pull   # or copy scripts/backup-data.sh and scripts/restore-data.sh to /opt/fuchsclan/scripts
sudo OFFSITE_DIR=/mnt/nas/casa-baia ./scripts/backup-data.sh
ls -lh /var/backups/casa-baia
```

Then schedule it nightly in root's crontab (`sudo crontab -e`):

```cron
30 3 * * * COMPOSE_DIR=/opt/fuchsclan OFFSITE_DIR=/mnt/nas/casa-baia KEEP_DAYS=14 /opt/fuchsclan/scripts/backup-data.sh >> /var/log/casa-baia-backup.log 2>&1
```

The script exits with an error when the website container or its volume is missing, the disk has too little free space for the archive (it keeps 200 MB free for the website), the archive is damaged or empty, or `OFFSITE_DIR` is not mounted.

On every failure it mails the output of the run through SMTP2GO, using `SMTP2GO_API_KEY` and `BOOKING_CONFIRMATION_FROM` from `.env.production`, the same settings as the booking mails. The mail goes to `BOOKING_ADMIN_EMAIL`; set `ALERT_EMAIL` in the cron line to send it elsewhere, or `ALERT_EMAIL=off` to send none. `curl` must be installed (`apt install -y curl`). To test the mail once, run the script with a directory that is not mounted:

```sh
sudo OFFSITE_DIR=/mnt/does-not-exist /opt/fuchsclan/scripts/backup-data.sh
```

Successful runs send no mail. Check `/var/log/casa-baia-backup.log` now and then; it warns when no off-site target is set.

### Restore

`scripts/restore-data.sh` replaces all current data with an archive. It first saves the current state as `casa-baia-before-restore-*.tar.gz` in the backup directory (these are not deleted automatically), then stops the site, restores and restarts it:

```sh
cd /opt/fuchsclan
sudo ./scripts/restore-data.sh /var/backups/casa-baia/casa-baia-data-2026-12-11_033000.tar.gz --yes
curl --fail http://127.0.0.1/api/health
```

Test a restore now and then, for example on a test VM with a copy of the stack.
