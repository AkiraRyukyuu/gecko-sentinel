// Optional push channel. Sends new high/medium alerts to Telegram when configured.
import { config } from './config.js';

export async function notify(alerts, summary) {
  const { token, chat } = config.telegram;
  if (!token || !chat) return;
  const important = alerts.filter((a) => a.severity !== 'info').slice(0, 8);
  if (!important.length) return;
  const text = [`*${summary.headline}*`, ...important.map((a) => `• ${a.severity === 'high' ? '🔴' : '🟠'} ${a.title}`)].join('\n');
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, parse_mode: 'Markdown' }),
    signal: AbortSignal.timeout(15_000),
  });
}
