# HTTPS & Secure LAN Deployment Guide

This guide documents how to run the Pinjaman system securely over a local office LAN using HTTPS/TLS so login credentials, JWT tokens, customer KYC photos, and WhatsApp gateway tokens are never transmitted in plaintext.

---

## 1. Required Environment Variables

Set these environment variables before starting `node server/index.js` in production/LAN mode:

| Variable | Required | Example | Purpose |
|---|---|---|---|
| `NODE_ENV` | Yes | `production` | Enforces strict `JWT_SECRET` validation (`server/auth.js`) |
| `JWT_SECRET` | Yes (min 16 chars) | 64-char random hex string | Signs JWT auth tokens and derives AES-256-GCM key fallback |
| `PORT` | Optional | `5000` | Node backend bind port (default `5000`) |
| `WA_API_PROVIDER` | Optional | `official` \| `fonnte` \| `waha` \| `direct` | Overrides UI provider setting |
| `WA_API_ENDPOINT` | Optional | `https://graph.facebook.com/v19.0/...` | Overrides UI gateway endpoint |
| `WA_API_TOKEN` | Recommended if using WA API | Secret gateway token | Kept outside SQLite DB and never sent in API responses |
| `WA_SECRET_KEY` | Optional | Separate 32+ char random string | Dedicated key for encrypting UI-entered WA tokens at rest |
| `PINJAMAN_BACKUP_RETENTION` | Optional | `30` | Maximum number of `.sqlite` backups kept during automatic rotation |

### Generate a strong `JWT_SECRET` (PowerShell):
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 2. TLS Reverse Proxy Setup (Recommended for LAN)

Keep the Express backend bound locally (`127.0.0.1:5000` or behind your firewall) and terminate TLS at a local reverse proxy such as **Caddy** or **Nginx**.

### Option A: Caddy (Automatic Internal LAN Certificate Authority)

Install Caddy and create a `Caddyfile`:

```caddy
https://pinjaman.lan, https://192.168.1.50 {
    tls internal

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
        Referrer-Policy "strict-origin-when-cross-origin"
    }

    reverse_proxy 127.0.0.1:5000 {
        flush_interval -1
    }
}
```

> `flush_interval -1` ensures real-time Server-Sent Events (`/api/sync/events`) stream immediately without buffering.

Trust Caddy's local root CA certificate on client devices (Windows/Android/iOS) inside your office LAN so browsers show a valid HTTPS padlock and PWA installation works seamlessly.

### Option B: Nginx with Self-Signed or mkcert LAN Certificate

Generate a local trusted certificate using `mkcert`:
```powershell
mkcert -install
mkcert pinjaman.lan 192.168.1.50 localhost 127.0.0.1
```

Configure `nginx.conf`:
```nginx
server {
    listen 443 ssl http2;
    server_name pinjaman.lan 192.168.1.50;

    ssl_certificate     C:/certs/pinjaman.lan+3.pem;
    ssl_certificate_key C:/certs/pinjaman.lan+3-key.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    client_max_body_size 15M;

    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;

    location /api/sync/events {
        proxy_pass http://127.0.0.1:5000;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 24h;
    }

    location / {
        proxy_pass http://127.0.0.1:5000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name pinjaman.lan 192.168.1.50;
    return 301 https://$host$request_uri;
}
```

---

## 3. LAN & Credential Hardening Checklist

1. **Change default user passwords immediately** on first login (`owner`, `admin`, `kasir`, `staff`) via Settings / Change Password.
2. **Restrict OS file permissions** on `data/`, `backups/`, and `uploads/` to the service user running Node.js.
3. **Allow only port 443 (HTTPS)** through Windows Firewall on the LAN host; block external access to port `5000` once the reverse proxy is active.
4. **Verify CORS & Headers** if accessing via custom LAN hostname — frontend and API are served from the same origin when built (`npm run build`), avoiding cross-origin token issues.
5. **PWA Note:** Service workers (`public/sw.js`) and Android/iOS "Add to Home Screen" require HTTPS on non-`localhost` LAN IPs/hostnames. Serving over HTTPS via Caddy/Nginx satisfies this browser requirement automatically.
