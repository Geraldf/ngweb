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

## Updates and rollback

Before an update, back up the media volume. Then pull the new image and recreate the container. Always pass `--env-file .env.production`: without it Compose ignores the file, and settings such as `CLIENT_ORIGIN` or the mail key fall back to their defaults.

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

Back up the `media_data` Docker volume on the VM to storage outside that VM. Test restoration periodically; image metadata and uploaded files are both inside `/app/data/media`.
