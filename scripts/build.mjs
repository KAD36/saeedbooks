import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const mode = (process.env.APP_MODE || 'both').trim().toLowerCase();

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

// Strictly isolate static assets: admin deployment omits public files & index/src completely
if (mode !== 'admin') {
  fs.cpSync(path.join(root, 'public'), distDir, { recursive: true });
  fs.copyFileSync(path.join(root, 'index.html'), path.join(distDir, 'index.html'));
  fs.cpSync(path.join(root, 'src'), path.join(distDir, 'src'), { recursive: true });
} else {
  // Minimal non-dotfile marker so Vercel outputDirectory exists cleanly while blocked from external serving
  fs.writeFileSync(path.join(distDir, '_build_marker'), '', 'utf8');
}

console.log(`Built dist/ for APP_MODE=${mode}`);
