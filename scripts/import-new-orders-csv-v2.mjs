#!/usr/bin/env node

import fs from 'node:fs/promises';
import os from 'node:os';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const TEST_ENDPOINT = 'https://petmama-test.kotocafe.ru/api/legacy/orders';
const PROD_ENDPOINT = 'https://petmama-prod.kotocafe.ru/api/legacy/orders';

function defaultEndpoint() {
  if (process.env.PETMAMA_IMPORT_ENDPOINT) return process.env.PETMAMA_IMPORT_ENDPOINT;
  return os.hostname() === 'petmama-prod' ? PROD_ENDPOINT : TEST_ENDPOINT;
}

const DEFAULT_ENDPOINT = defaultEndpoint();
const DEFAULT_STAGE = 'Новый сайт';
const DAY_MS = 86400000;

function clean(value) { return value == null ? '' : String(value).trim(); }
function boolish(value) {
  const v = clean(value).toLowerCase();
  if (['1', 'true', 'yes', 'да', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'нет', 'off', ''].includes(v)) return false;
  return null;
}
function numberOrNull(value) {
  const v = clean(value).replace(',', '.');
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function usage() {
  return `Petmama CSV order importer v2\n\nUsage:\n  node scripts/import-new-orders-csv-v2.mjs --file=scripts/orders.csv --dry-run\n  node scripts/import-new-orders-csv-v2.mjs --file=scripts/orders.csv --apply\n\nOptions:\n  --file=PATH          Legacy CSV (required)\n  --endpoint=URL       Default: ${DEFAULT_ENDPOINT}\n  --stage=NAME         Default: ${DEFAULT_STAGE}\n  --all-stages         Disable Stage filter\n  --apply              POST orders; without it this is a dry-run\n  --dry-run            Explicit dry-run\n  --report=PATH        JSON report path\n  --timeout-ms=N       Default: 15000\n  --help\n\nRequires the TEST endpoint patch that supports order.schedule_mode, order.visit_dates and order.address.full.\n`;
}

function parseArgs(argv) {
  const args = { file: null, endpoint: DEFAULT_ENDPOINT, stage: DEFAULT_STAGE, allStages: false, apply: false, report: null, timeoutMs: 15000, help: false };
  for (const arg of argv) {
    if (arg === '--apply') args.apply = true;
    else if (arg === '--dry-run') args.apply = false;
    else if (arg === '--all-stages') args.allStages = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg.startsWith('--file=')) args.file = arg.slice(7);
    else if (arg.startsWith('--endpoint=')) args.endpoint = arg.slice(11);
    else if (arg.startsWith('--stage=')) args.stage = arg.slice(8);
    else if (arg.startsWith('--report=')) args.report = arg.slice(9);
    else if (arg.startsWith('--timeout-ms=')) args.timeoutMs = Number(arg.slice(13));
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs < 1000) throw new Error('--timeout-ms must be >= 1000');
  return args;
}

export function parseDelimited(text, delimiter = ';') {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = []; let row = []; let field = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch === '\r') { if (text[i + 1] === '\n') i += 1; row.push(field); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (quoted) throw new Error('Malformed CSV: unterminated quoted field');
  if (field.length || row.length) { row.push(field); rows.push(row); }
  while (rows.length && rows.at(-1).every(v => v === '')) rows.pop();
  if (!rows.length) return [];
  const headers = rows[0].map(h => h.trim());
  if (new Set(headers).size !== headers.length) throw new Error('CSV contains duplicate column names');
  return rows.slice(1).map((values, index) => {
    const obj = { __row: index + 2 };
    headers.forEach((header, col) => { obj[header] = values[col] ?? ''; });
    return obj;
  });
}

export function normalizePhone(value) {
  const digits = clean(value).replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 11 && digits.startsWith('8')) return `+7${digits.slice(1)}`;
  if (digits.length === 11 && digits.startsWith('7')) return `+${digits}`;
  if (digits.length === 10) return `+7${digits}`;
  return `+${digits}`;
}

function parseIso(value) {
  const v = clean(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v ? d : null;
}
function iso(d) { return d.toISOString().slice(0, 10); }
function ddmmyyyy(v) { const [y,m,d] = v.split('-'); return `${d}.${m}.${y}`; }
function addDays(date, days) { return new Date(date.getTime() + days * DAY_MS); }

const RU_MONTHS = {
  'января':1,'январь':1,'февраля':2,'февраль':2,'марта':3,'март':3,'апреля':4,'апрель':4,
  'мая':5,'май':5,'июня':6,'июнь':6,'июля':7,'июль':7,'августа':8,'август':8,
  'сентября':9,'сентябрь':9,'октября':10,'октябрь':10,'ноября':11,'ноябрь':11,'декабря':12,'декабрь':12,
};

function uniqueSortedDates(values) {
  return [...new Set(values)].sort();
}

function parseCustomVisitDates(row, startIso, endIso) {
  const start = parseIso(startIso); const end = parseIso(endIso);
  const sources = [clean(row.comments_val), clean(row.comment_form), clean(row.task), clean(row['Описание'])].filter(Boolean);
  const text = sources.join(' ');
  const found = [];

  // Explicit DD.MM.YYYY / DD-MM-YYYY.
  for (const m of text.matchAll(/\b(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})\b/g)) {
    const candidate = `${m[3]}-${String(m[2]).padStart(2,'0')}-${String(m[1]).padStart(2,'0')}`;
    if (parseIso(candidate)) found.push(candidate);
  }

  // Russian lists such as "7, 9, 11, 13 октября".
  const lower = text.toLowerCase();
  for (const [monthWord, month] of Object.entries(RU_MONTHS)) {
    const re = new RegExp(`((?:\\d{1,2}\\s*,\\s*)*\\d{1,2}(?:\\s+и\\s+\\d{1,2})?)\\s+${monthWord}`, 'g');
    for (const match of lower.matchAll(re)) {
      const days = match[1].match(/\d{1,2}/g)?.map(Number) || [];
      for (const day of days) {
        let year = start.getUTCFullYear();
        // If interval crosses New Year, choose the year that puts the date inside range.
        for (const y of [start.getUTCFullYear(), end.getUTCFullYear()]) {
          const candidate = `${y}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
          const d = parseIso(candidate);
          if (d && d >= start && d <= end) { year = y; break; }
        }
        const candidate = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
        const d = parseIso(candidate);
        if (d && d >= start && d <= end) found.push(candidate);
      }
    }
  }

  return uniqueSortedDates(found).filter(v => {
    const d = parseIso(v); return d >= start && d <= end;
  });
}

export function buildVisitDates(row) {
  const startIso = clean(row['Старт_дата']); const endIso = clean(row['Конец_дата']);
  const start = parseIso(startIso); const end = parseIso(endIso); const mode = clean(row.daymode_val).toLowerCase();
  if (!start || !end || end < start) return [];
  if (mode === 'каждый день') {
    const out = []; for (let d = start; d <= end; d = addDays(d,1)) out.push(iso(d)); return out;
  }
  if (mode === 'через день') {
    const out = []; for (let d = start; d <= end; d = addDays(d,2)) out.push(iso(d)); return out;
  }
  if (mode === 'по графику') return parseCustomVisitDates(row, startIso, endIso);
  return [];
}

function scheduleMode(dayMode) {
  return ({'каждый день':'daily','через день':'every_other_day','по графику':'custom'})[clean(dayMode).toLowerCase()] || null;
}
function animalType(value) {
  const v = clean(value).toLowerCase();
  if (v.includes('кош')) return 'cat';
  if (v.includes('соб')) return 'dog';
  return null;
}

export function validateRow(row) {
  const errors = [];
  const externalid = clean(row.externalid), name = clean(row.Name), email = clean(row.Email), phone = normalizePhone(row.Phone);
  const address = clean(row['Адрес']), start = parseIso(row['Старт_дата']), end = parseIso(row['Конец_дата']);
  const mode = scheduleMode(row.daymode_val), duration = numberOrNull(row.duration_val), animals = numberOrNull(row.animals_val), visitsPerDay = numberOrNull(row.Raz || 1);
  if (!externalid || !/^\d+$/.test(externalid)) errors.push('externalid must contain digits only');
  if (!name) errors.push('Name is empty');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Email is invalid');
  if (!phone) errors.push('Phone is empty');
  if (!address) errors.push('Адрес is empty');
  if (!start) errors.push('Старт_дата must be YYYY-MM-DD');
  if (!end) errors.push('Конец_дата must be YYYY-MM-DD');
  if (start && end && end < start) errors.push('Конец_дата is before Старт_дата');
  if (!mode) errors.push(`unsupported daymode_val: ${clean(row.daymode_val) || '(empty)'}`);
  if (![20,40].includes(duration)) errors.push(`unsupported duration_val: ${clean(row.duration_val) || '(empty)'}`);
  if (![1,2].includes(visitsPerDay)) errors.push(`unsupported Raz/visits_per_day: ${clean(row.Raz) || '(empty)'}`);
  if (!Number.isInteger(animals) || animals < 1 || animals > 8) errors.push('animals_val must be integer 1..8');
  if (!animalType(row.animal_type)) errors.push(`unsupported animal_type: ${clean(row.animal_type) || '(empty)'}`);
  const visits = buildVisitDates(row);
  if (mode && visits.length === 0) errors.push('could not determine visit_dates');
  if (mode === 'custom' && visits.length === 0) errors.push('custom schedule requires explicit visit dates in comments/task/description');
  return errors;
}

export function mapRowToPayload(row) {
  const externalid = clean(row.externalid);
  const visits = buildVisitDates(row);
  const mode = scheduleMode(row.daymode_val);
  const comments = clean(row.comments_val) || clean(row.comment_form) || null;
  const description = clean(row['Описание']) || '';
  const legacyAmount = numberOrNull(row['Оплата']);
  const legacyNannyAmount = numberOrNull(row['Няне']);
  const selectedNanny = clean(row['Выбранная няня']) || null;
  const preferredMessenger = boolish(row.whatsapp_val) ? 'whatsapp' : null;
  const vet = boolish(row.vet_val) === true;

  return {
    source: 'legacy_order',
    source_version: 2,
    legacy_order_id: externalid,
    client: {
      name: clean(row.Name),
      phone: normalizePhone(row.Phone),
      email: clean(row.Email).toLowerCase(),
    },
    order: {
      town: clean(row['Город']) || 'Москва',
      metro: clean(row['Метро']) || clean(row.metroyandex) || '',
      address: { full: clean(row['Адрес']) },
      date_from: ddmmyyyy(clean(row['Старт_дата'])),
      date_to: ddmmyyyy(clean(row['Конец_дата'])),
      duration: numberOrNull(row.duration_val),
      visits_per_day: numberOrNull(row.Raz) || 1,
      animals_count: numberOrNull(row.animals_val),
      animal_type: animalType(row.animal_type),
      comments: comments || '',
      preferred_messenger: preferredMessenger,
      schedule_mode: mode,
      ...(mode === 'custom' ? { visit_dates: visits } : {}),
      selected_nanny: selectedNanny,
      services: {
        vet_pills: false,
        vet_injection: false,
        vet_other: vet,
        vet_details: clean(row.vet_description_val) || '',
        combfur: boolish(row.combfur_val) === true,
        cutclaws: boolish(row.cutclaws_val) === true,
        keys: boolish(row.keys_val) === true,
        raw: {
          play: boolish(row.play_val), video: boolish(row.video_val), feed: boolish(row.feed_val), wash: boolish(row.wash_val),
        },
      },
      legacy_calculation: { amount: legacyAmount, nanny_amount: legacyNannyAmount },
      legacy_description: description,
      legacy_description_for_nanny: description,
    },
  };
}

function defaultReportPath() { return `/tmp/petmama-orders-import-v2-${new Date().toISOString().replace(/[:.]/g,'-')}.json`; }
async function postJson(url, body, timeoutMs) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method:'POST', headers:{'content-type':'application/json','accept':'application/json'}, body:JSON.stringify(body), signal:controller.signal });
    const text = await response.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
    return { status:response.status, ok:response.ok, json, text: json ? null : text.slice(0,2000) };
  } finally { clearTimeout(timer); }
}

export async function runImport(args) {
  const rows = parseDelimited(await fs.readFile(args.file,'utf8'), ';');
  const seen = new Set();
  const report = { mode:args.apply?'apply':'dry-run', source_file:args.file, endpoint:args.endpoint, stage_filter:args.allStages?null:args.stage, started_at:new Date().toISOString(), totals:{rows:rows.length,selected:0,filtered_stage:0,duplicate_in_csv:0,invalid:0,would_send:0,created:0,already_imported:0,errors:0}, rows:[] };
  for (const row of rows) {
    const externalid = clean(row.externalid), stage = clean(row.Stage);
    const item = { row:row.__row, externalid:externalid||null, stage, action:null };
    if (!args.allStages && stage !== args.stage) { item.action='filtered_stage'; report.totals.filtered_stage++; report.rows.push(item); continue; }
    report.totals.selected++;
    if (externalid && seen.has(externalid)) { item.action='duplicate_in_csv'; report.totals.duplicate_in_csv++; report.rows.push(item); continue; }
    if (externalid) seen.add(externalid);
    const errors = validateRow(row);
    if (errors.length) { item.action='invalid'; item.errors=errors; report.totals.invalid++; report.rows.push(item); continue; }
    const visits = buildVisitDates(row); const payload = mapRowToPayload(row); item.payload = payload; item.visit_count = visits.length;
    if (!args.apply) { item.action='would_send'; report.totals.would_send++; report.rows.push(item); continue; }
    try {
      const response = await postJson(args.endpoint,payload,args.timeoutMs); item.http_status=response.status; item.response=response.json??response.text;
      if (response.status===200 && response.json?.duplicate===true) { item.action='already_imported'; item.order_id=response.json?.order_id??null; report.totals.already_imported++; }
      else if (response.status===201 && response.ok) { item.action='created'; item.order_id=response.json?.order_id??null; report.totals.created++; }
      else { item.action='error'; report.totals.errors++; }
    } catch (error) { item.action='error'; item.error=error?.name==='AbortError'?`request timeout after ${args.timeoutMs} ms`:String(error?.message??error); report.totals.errors++; }
    report.rows.push(item);
  }
  report.finished_at=new Date().toISOString(); return report;
}

async function main() {
  let args; try { args=parseArgs(process.argv.slice(2)); } catch (e) { console.error(`Argument error: ${e.message}`); console.error(usage()); process.exitCode=2; return; }
  if (args.help) { console.log(usage()); return; }
  if (!args.file) { console.error('Missing required --file=PATH'); console.error(usage()); process.exitCode=2; return; }
  console.log(args.apply ? `APPLY: POSTing selected rows to ${args.endpoint}` : 'DRY RUN: no orders will be created. Use --apply to write.');
  let report; try { report=await runImport(args); } catch (e) { console.error(`Import failed before completion: ${e.stack||e.message}`); process.exitCode=1; return; }
  const reportPath=args.report||defaultReportPath(); await fs.writeFile(reportPath,`${JSON.stringify(report,null,2)}\n`,'utf8');
  console.log(JSON.stringify(report.totals,null,2)); console.log(`Report: ${reportPath}`);
  if (report.totals.errors||report.totals.invalid||report.totals.duplicate_in_csv) process.exitCode=1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
