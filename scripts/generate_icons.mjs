/**
 * generate_icons.mjs
 * Generates PWA icons (192x192, 512x512) and a favicon (32x32)
 * from the company logo (public/logo.jpg).
 *
 * Usage: node scripts/generate_icons.mjs
 */
import sharp from 'sharp';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const logoPath = path.join(root, 'public', 'logo.jpg');
const publicDir = path.join(root, 'public');

// The logo has a cream/off-white background (approx #F5F0E8).
// We embed the logo on a white square with 10% padding for clean icon look.

async function generateIcon(size, outputPath) {
  const padding = Math.round(size * 0.10);   // 10% padding
  const innerSize = size - padding * 2;

  await sharp(logoPath)
    .resize(innerSize, innerSize, {
      fit: 'contain',
      background: { r: 245, g: 240, b: 232, alpha: 1 }, // match logo bg #F5F0E8
    })
    .extend({
      top: padding,
      bottom: padding,
      left: padding,
      right: padding,
      background: { r: 245, g: 240, b: 232, alpha: 1 },
    })
    .png()
    .toFile(outputPath);

  const stat = fs.statSync(outputPath);
  console.log(`✓ Generated ${path.basename(outputPath)} (${size}×${size} px, ${(stat.size / 1024).toFixed(1)} KB)`);
}

async function main() {
  if (!fs.existsSync(logoPath)) {
    console.error('ERROR: public/logo.jpg not found');
    process.exit(1);
  }

  // PWA icons
  await generateIcon(192, path.join(publicDir, 'icon-192.png'));
  await generateIcon(512, path.join(publicDir, 'icon-512.png'));

  // Favicon (32x32) — also save as favicon.ico equivalent (PNG)
  await generateIcon(32,  path.join(publicDir, 'favicon-32.png'));
  await generateIcon(16,  path.join(publicDir, 'favicon-16.png'));

  console.log('\nAll icons generated in public/');
}

main().catch(err => { console.error(err); process.exit(1); });
