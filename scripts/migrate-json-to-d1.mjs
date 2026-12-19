#!/usr/bin/env node
/**
 * Safe, repeatable migration script: Node.js data/dynamic-qrs.json -> Cloudflare D1 SQL
 *
 * Usage:
 *   node scripts/migrate-json-to-d1.mjs --input ../qr-studio-prod/data/dynamic-qrs.json --dry-run
 *   node scripts/migrate-json-to-d1.mjs --input ./data/dynamic-qrs.json --output ./migrations/0002_migrated_data.sql
 *
 * Guarantees:
 * - Never modifies or deletes the source JSON file.
 * - Preserves existing QR IDs, names, destination URLs, enabled states, scan counts, daily stats, and recent scans.
 * - Hashes existing plaintext `manageToken` values using SHA-256 so existing browser localStorage tokens keep working.
 * - Generates idempotent SQL (`INSERT OR IGNORE` / `WHERE NOT EXISTS`) so re-runs do not duplicate or overwrite data.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function parseArgs(argv) {
  const args = {
    input: 'data/dynamic-qrs.json',
    output: 'migrations/0002_migrated_data.sql',
    dryRun: false,
    alreadyHashed: false
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--already-hashed') args.alreadyHashed = true;
    else if (a === '--input' && argv[i + 1]) args.input = argv[++i];
    else if (a === '--output' && argv[i + 1]) args.output = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/migrate-json-to-d1.mjs [--input <json>] [--output <sql>] [--dry-run] [--already-hashed]');
      process.exit(0);
    }
  }
  return args;
}

function sqlStr(val) {
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str), 'utf8').digest('hex');
}

function main() {
  const args = parseArgs(process.argv);
  const inputPath = path.resolve(args.input);
  const outputPath = path.resolve(args.output);

  if (!fs.existsSync(inputPath)) {
    console.error(`Error: Input JSON file not found: ${inputPath}`);
    process.exit(1);
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  } catch (err) {
    console.error(`Error: Failed to parse JSON from ${inputPath}: ${err.message}`);
    process.exit(1);
  }

  const recordsObj = (parsed && typeof parsed === 'object' && parsed.records && typeof parsed.records === 'object')
    ? parsed.records
    : {};

  const entries = Object.entries(recordsObj);
  const lines = [
    '-- Auto-generated idempotent migration from data/dynamic-qrs.json',
    `-- Generated at: ${new Date().toISOString()}`,
    '-- Safe to re-run: uses INSERT OR IGNORE and guarded recent_scans inserts.',
    ''
  ];

  let migratedQrs = 0;
  let migratedDaily = 0;
  let migratedRecent = 0;
  let skipped = 0;

  for (const [key, rec] of entries) {
    if (!rec || typeof rec !== 'object') {
      skipped++;
      continue;
    }
    const id = String(rec.id || key || '').trim();
    if (!/^[A-Za-z0-9_-]{6,32}$/.test(id)) {
      console.warn(`Skipping invalid QR ID: ${id}`);
      skipped++;
      continue;
    }
    const rawToken = String(rec.manageToken || '').trim();
    const existingHash = String(rec.manageTokenHash || '').trim();
    let tokenHash = '';
    if (existingHash && /^[a-f0-9]{64}$/i.test(existingHash)) {
      tokenHash = existingHash.toLowerCase();
    } else if (rawToken) {
      tokenHash = (args.alreadyHashed && /^[a-f0-9]{64}$/i.test(rawToken))
        ? rawToken.toLowerCase()
        : sha256Hex(rawToken);
    } else {
      console.warn(`Skipping QR "${id}": missing manageToken.`);
      skipped++;
      continue;
    }

    const name = String(rec.name || 'Untitled Dynamic QR').trim().slice(0, 60) || 'Untitled Dynamic QR';
    const dest = String(rec.destinationUrl || '').trim();
    if (!dest) {
      console.warn(`Skipping QR "${id}": missing destinationUrl.`);
      skipped++;
      continue;
    }
    const enabled = rec.enabled === false ? 0 : 1;
    const scanCount = Math.max(0, Number.isFinite(Number(rec.scanCount)) ? Math.floor(Number(rec.scanCount)) : 0);
    const createdAt = Number.isFinite(Number(rec.createdAt)) ? Math.floor(Number(rec.createdAt)) : Date.now();
    const updatedAt = Number.isFinite(Number(rec.updatedAt)) ? Math.floor(Number(rec.updatedAt)) : createdAt;

    lines.push(
      `INSERT OR IGNORE INTO dynamic_qrs (id, manage_token_hash, name, destination_url, enabled, scan_count, created_at, updated_at) VALUES (${sqlStr(id)}, ${sqlStr(tokenHash)}, ${sqlStr(name)}, ${sqlStr(dest)}, ${enabled}, ${scanCount}, ${createdAt}, ${updatedAt});`
    );
    migratedQrs++;

    if (rec.dailyStats && typeof rec.dailyStats === 'object') {
      for (const [day, cnt] of Object.entries(rec.dailyStats)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
        const c = Math.max(0, Math.floor(Number(cnt) || 0));
        lines.push(
          `INSERT OR IGNORE INTO dynamic_daily_stats (qr_id, day, count) VALUES (${sqlStr(id)}, ${sqlStr(day)}, ${c});`
        );
        migratedDaily++;
      }
    }

    if (Array.isArray(rec.recentScans)) {
      const recent = rec.recentScans.slice(0, 30);
      for (const scan of recent) {
        if (!scan || typeof scan !== 'object') continue;
        const ts = Number.isFinite(Number(scan.ts)) ? Math.floor(Number(scan.ts)) : createdAt;
        const device = String(scan.device || 'Other').slice(0, 20);
        lines.push(
          `INSERT INTO dynamic_recent_scans (qr_id, ts, device) SELECT ${sqlStr(id)}, ${ts}, ${sqlStr(device)} WHERE NOT EXISTS (SELECT 1 FROM dynamic_recent_scans WHERE qr_id = ${sqlStr(id)} AND ts = ${ts} AND device = ${sqlStr(device)});`
        );
        migratedRecent++;
      }
    }
  }

  lines.push('');

  const summary = {
    inputPath,
    outputPath: args.dryRun ? '(dry-run, not written)' : outputPath,
    dryRun: args.dryRun,
    totalSourceRecords: entries.length,
    migratedQrs,
    migratedDaily,
    migratedRecent,
    skipped
  };

  if (args.dryRun) {
    console.log('[DRY RUN] Migration summary (no files written, source JSON untouched):');
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, lines.join('\n'), 'utf8');
  console.log('Migration SQL generated successfully (source JSON untouched):');
  console.log(JSON.stringify(summary, null, 2));
}

main();
