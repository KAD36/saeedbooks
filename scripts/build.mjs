import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const mode = (process.env.APP_MODE || 'both').trim().toLowerCase();

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

// Always copy static brand and book cover assets
fs.cpSync(path.join(root, 'public'), distDir, { recursive: true });

// In admin-only Vercel project, omit index.html & public catalog JS so `/` routes cleanly to /api/portal
if (mode !== 'admin') {
  fs.copyFileSync(path.join(root, 'index.html'), path.join(distDir, 'index.html'));
  fs.cpSync(path.join(root, 'src'), path.join(distDir, 'src'), { recursive: true });
}

console.log(`Built dist/ for APP_MODE=${mode}`);
