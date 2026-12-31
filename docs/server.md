# Setting up the server

You need a server with a public IP address (the smallest Hetzner Cloud server is enough), a domain name, and an authenticator app on your phone.

These steps are for a server where nothing else uses ports 80 and 443. If something does, see [Another web server](#another-web-server).

## 1. Point an address at the server

At the company where you have your domain, add a DNS record:

| Type | Name | Value |
| --- | --- | --- |
| A | `updates` | the server's IPv4 address |
| AAAA | `updates` | the server's IPv6 address (leave this out if you don't use it) |

Wait until `ping updates.example.com` shows the server's address. The certificate can't be made before that.

If you use a Hetzner firewall, allow incoming TCP 80 and 443, and UDP 443.

## 2. Install Docker and get homeport

On the server, install [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin. Then:

```bash
git clone --branch v1.0.0 https://github.com/Schmiemandev/homeport.git homeport
cd homeport
./homeport setup
```

`setup` asks for the address (`updates.example.com`) and a password of at least 10 characters, and shows a QR code. Scan that with your authenticator app straight away: it isn't shown again.

After about a minute homeport is on `https://updates.example.com`. The HTTPS certificate is made and renewed for you.

## Maintenance

| Command | What it does |
| --- | --- |
| `./homeport status` | shows if it is running |
| `./homeport logs` | shows what the server says |
| `./homeport update` | makes a backup and installs the newest release, if there is one |
| `./homeport backup` | saves everything in `backups/`; homeport stops for a few seconds |
| `./homeport restore backups/<file>.tar` | puts a backup back; the data of before is kept next to it |
| `./homeport admin` | sets a new password and authenticator code, and logs everyone out |

It starts by itself when the server restarts.

### Backups

Everything is in the `data` folder: the database and the APKs. A backup is one file with all of it, so copy it to another computer now and then:

```bash
scp you@updates.example.com:homeport/backups/homeport-20261228-120000.tar .
```

Only the newest backup is kept. To keep more, set `HOMEPORT_BACKUPS`: `HOMEPORT_BACKUPS=7 ./homeport backup`. Each one holds every APK, so mind the disk.

To move to another server: clone homeport there, copy `.env` and a backup to it, run `docker compose build` and `./homeport restore <file>`, and change the DNS record.

To make one every night, run this as root (for a homeport in `/opt/homeport`):

```bash
echo '30 4 * * * root cd /opt/homeport && ./homeport backup >/dev/null' > /etc/cron.d/homeport
```

## Settings

They are in `.env`. Run `docker compose up -d` after a change.

| Setting | Meaning |
| --- | --- |
| `HOMEPORT_DOMAIN` | the address, without `https://` |
| `HOMEPORT_MAX_APK_MB` | the biggest APK you can upload |
| `HOMEPORT_GOOGLE_API_KEY` | optional: checks if apps are [registered with Google](google-rules.md#let-homeport-check-it) |
| `TZ` | the time zone of the dates on the pages |

Think twice before changing the address: it is built into every app you released. Keep the old address working until every phone has a version with the new one.

## Another web server

When the server already runs a web server, homeport's own Caddy stays off and the other one passes visitors on to homeport.

### Nginx with Certbot

Do this instead of step 2 above, after installing Docker. Everything is done as root (`sudo -i`), in a folder only root can open: other programs on the server can't read homeport's data that way.

```bash
git clone --branch v1.0.0 https://github.com/Schmiemandev/homeport.git /opt/homeport
chmod 700 /opt/homeport
cd /opt/homeport
cp nginx/compose.override.yaml .
./homeport setup
```

Then Nginx. Put your own address in the first line:

```bash
domain=updates.example.com
sed "s/updates.example.com/$domain/" nginx/homeport.conf > /etc/nginx/sites-available/homeport
ln -s /etc/nginx/sites-available/homeport /etc/nginx/sites-enabled/homeport
nginx -t && systemctl reload nginx
certbot --nginx --redirect -d "$domain"
```

Certbot gets the certificate, adds HTTPS to the file and renews it from then on.

When you raise `HOMEPORT_MAX_APK_MB`, raise `client_max_body_size` in the Nginx file too.

### Other web servers

Use the same `compose.override.yaml` and send `https://updates.example.com` to `http://127.0.0.1:3900`. The other web server has to:

- pass on the original `Host` header;
- set `X-Forwarded-For` to the visitor's address, and not trust what the visitor sends (wrong logins are counted per address);
- allow uploads as big as `HOMEPORT_MAX_APK_MB`;
- keep the addresses of install links out of its log, because the app's key is in them.
