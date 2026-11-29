import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { bootstrapDatabase } from './bootstrap.js';
import { authRouter } from './routes/authRoutes.js';
import { companyRouter } from './routes/companyRoutes.js';
import { userRouter } from './routes/userRoutes.js';
import { customerRouter } from './routes/customerRoutes.js';
import { collateralRouter } from './routes/collateralRoutes.js';
import { transactionRouter, setBroadcastSSE } from './routes/transactionRoutes.js';
import { paymentRouter, setBroadcastSSEPayment } from './routes/paymentRoutes.js';
import { financialRouter } from './routes/financialRoutes.js';
import { reportRouter } from './routes/reportRoutes.js';
import { backupRouter } from './routes/backupRoutes.js';
import { auditRouter } from './routes/auditRoutes.js';
import { waRouter } from './routes/waRoutes.js';
import { updateOverdueTransactions } from './financial.js';
import { createDatabaseBackup } from './backup.js';
import { apiRateLimit } from './middleware/rate-limiter.js';
import { authenticateUploads } from './middleware/auth-uploads.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize schema and execute verified migrations before handling requests
export function startApp(options = {}) {
  if (!options.skipBootstrap) {
    bootstrapDatabase();
  }

  const app = express();
  const PORT = process.env.PORT || 5000;

  // Configurable CORS for local dev and online deployments (Vercel, custom domain)
  const allowedOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map(s => s.trim())
    : [];

  const corsOptions = {
    origin: (origin, callback) => {
      // Allow requests with no origin (curl, mobile apps, same-origin, server-to-server)
      if (!origin) return callback(null, true);

      // If wildcard is configured
      if (allowedOrigins.includes('*')) return callback(null, true);

      // Check explicit configured origins
      if (allowedOrigins.includes(origin)) return callback(null, true);

      // Automatically allow localhost on any port
      if (/^https?:\/\/localhost(:\d+)?$/.test(origin) || /^https?:\/\/127\.0\.0\.1(:\d+)?$/.test(origin)) {
        return callback(null, true);
      }

      // Automatically allow all Vercel deployment preview and production domains (*.vercel.app)
      if (/^https:\/\/[a-zA-Z0-9_\-.]+\.vercel\.app$/.test(origin)) {
        return callback(null, true);
      }

      // If CORS_ORIGIN is not set at all, allow as safe default
      if (allowedOrigins.length === 0) {
        return callback(null, true);
      }

      callback(new Error(`Akses ditolak oleh CORS: Origin ${origin} tidak diizinkan.`));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Idempotency-Key'],
    credentials: true
  };

  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Protected uploads directory (logo public for login screen, KYC/proofs require JWT)
  const uploadsDir = path.join(__dirname, '..', 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  app.use('/uploads', authenticateUploads, express.static(uploadsDir));

  // Real-time Server-Sent Events (SSE)
  const sseClients = new Set();
  function broadcastEvent(data) {
    const payload = `data: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  setBroadcastSSE(broadcastEvent);
  setBroadcastSSEPayment(broadcastEvent);

  app.get('/api/sync/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    sseClients.add(res);
    res.write(`data: ${JSON.stringify({ event: 'connected', time: new Date().toISOString() })}\n\n`);

    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  // Global API rate limit & routes
  app.use('/api', apiRateLimit);
  app.use('/api/auth', authRouter);
  app.use('/api/company', companyRouter);
  app.use('/api/users', userRouter);
  app.use('/api/customers', customerRouter);
  app.use('/api/collaterals', collateralRouter);
  app.use('/api/transactions', transactionRouter);
  app.use('/api/payments', paymentRouter);
  app.use('/api/financial', financialRouter);
  app.use('/api/reports', reportRouter);
  app.use('/api/backup', backupRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/wa', waRouter);

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'online',
      app: 'Sistem Operasional Gadai & Pinjaman Pro',
      timestamp: new Date().toISOString(),
      active_sse_clients: sseClients.size
    });
  });

  // Serve frontend build
  const distDir = path.join(__dirname, '..', 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (!req.path.startsWith('/api') && !req.path.startsWith('/uploads')) {
        res.sendFile(path.join(distDir, 'index.html'));
      }
    });
  }

  return { app, PORT, broadcastEvent };
}

const noListen = process.env.PINJAMAN_NO_LISTEN === '1';
const created = startApp({ skipBootstrap: false });
export const app = created.app;

export let server = null;
if (!noListen) {
  const overdueTimer = setInterval(() => {
    try {
      const updated = updateOverdueTransactions();
      if (updated > 0) {
        created.broadcastEvent({ event: 'overdue_updated', count: updated });
      }
    } catch (err) {
      console.error('Scheduled overdue calculation error:', err);
    }
  }, 30 * 60 * 1000);
  if (typeof overdueTimer.unref === 'function') overdueTimer.unref();

  const backupTimer = setInterval(() => {
    try {
      createDatabaseBackup('SCHEDULED_DAILY', null);
    } catch (err) {
      console.error('Scheduled auto-backup error:', err);
    }
  }, 24 * 60 * 60 * 1000);
  if (typeof backupTimer.unref === 'function') backupTimer.unref();

  server = app.listen(created.PORT, '0.0.0.0', () => {
    console.log(`[PAWN-CORE] Server aktif di http://localhost:${created.PORT}`);
    console.log(`[PAWN-CORE] Data tersinkronisasi via SSE, SQLite WAL mode aktif.`);
  });
}
