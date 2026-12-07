// Captures demo screenshots with headless Chrome. Usage:
//   node scripts/screenshots.js <wallet> [watchlist]
// Requires the server running (npm start). No API keys are ever rendered by the UI.
import { chromium } from 'playwright-core';
import { publicStatus } from '../src/config.js';
import fs from 'node:fs';

const wallet = process.argv[2] || publicStatus().demoWallet;
const watch = process.argv[3] || 'JUP,BONK,WIF';
const base = process.env.APP_URL || 'http://localhost:8787';
const out = new URL('../screenshots/', import.meta.url).pathname;
fs.mkdirSync(out, { recursive: true });
const executablePath = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
await page.goto(`${base}/`, { waitUntil: 'networkidle' });
await page.fill('#wallet', wallet);
await page.fill('#watch', watch);
await page.screenshot({ path: `${out}01-start.png` });
await page.click('#scan');
await page.waitForTimeout(Number(process.env.WORKING_SHOT_DELAY_MS || 1200));
await page.screenshot({ path: `${out}02-agent-working.png` });
await page.waitForSelector('#out:not(.hidden)', { timeout: 280_000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}03-summary-alerts-cards.png` });
await page.screenshot({ path: `${out}04-full-page.png`, fullPage: true });
const cards = await page.$('#cards');
if (cards) await cards.screenshot({ path: `${out}05-token-cards.png` });
const usage = await page.$('.grid2');
if (usage) await usage.screenshot({ path: `${out}06-endpoints-and-solana.png` });
const bodyText = await page.innerText('body');
if (/api[_-]?key\s*[:=]\s*\S{8,}|CG-[A-Za-z0-9]{10,}/i.test(bodyText)) console.error('WARNING: possible key text on page');
await browser.close();
console.log('saved to', out);
