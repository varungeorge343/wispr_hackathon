import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler } from 'express';
import aiRouter from './routes/ai';
import careRouter from './routes/care';
import demoRouter from './routes/demo';
import doctorRouter from './routes/doctor';
import intakeRouter from './routes/intake';
import pharmacyRouter from './routes/pharmacy';
import { attachPhone } from './phone/socket';

// Optional .env for running without Docker (Compose passes the same values itself). No file, no keys needed.
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const app = express();
const port = Number(process.env.PORT) || 3000;
const webDir = fileURLToPath(new URL('../dist/web', import.meta.url));

app.use(express.json());
app.use('/api/intake', intakeRouter);
app.use('/api/doctor', doctorRouter);
app.use('/api/demo', demoRouter);
app.use('/api/ai', aiRouter);
app.use('/api/care', careRouter);
app.use('/api/pharmacy', pharmacyRouter);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'not found' });
});

// The views live in the URL hash; a typed path such as /doctor goes to it.
app.get(['/patient', '/care', '/doctor', '/pharmacist', '/demo'], (req, res) => {
  res.redirect(`/#${req.path.split('/')[1]}`);
});

// Built web app. In development, Vite serves it on port 5173 instead.
if (existsSync(webDir)) app.use(express.static(webDir));

// Never log request bodies: they hold health information.
const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = typeof err?.status === 'number' ? err.status : 500;
  if (status >= 500) console.error(err?.message ?? 'unknown error');
  res.status(status).json({ error: status >= 500 ? 'server error' : 'bad request' });
};
app.use(onError);

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Intake app running on http://localhost:${port}`);
});

// The phone line for a button phone. Refuses everything unless PHONE_STREAM_SECRET is set.
attachPhone(server);
