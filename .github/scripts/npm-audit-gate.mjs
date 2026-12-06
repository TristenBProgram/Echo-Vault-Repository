#!/usr/bin/env node
/**
 * Software Composition Analysis gate for CI (Scan Device phase 3).
 *
 * Runs `npm audit --omit=dev --json` in the current folder and FAILS the build
 * for any high or critical advisory, except ones listed in
 * .github/npm-audit-allowlist.json with a reason and an expiry date.
 *
 * Why an allowlist instead of lowering the audit level: a few advisories sit
 * in Expo/React Native build tooling (Metro and Expo CLI dev servers) that
 * the app cannot upgrade on its own and that never ship inside the app.
 * Lowering the level would also hide every NEW high/critical finding; the
 * allowlist hides only the named advisory, and only until it expires, so it
 * must be re-reviewed. Dependabot (.github/dependabot.yml) opens the upgrade
 * PRs that eventually let entries be removed.
 *
 * Usage (from the project folder to audit):
 *   node <repo>/.github/scripts/npm-audit-gate.mjs
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FAILING_SEVERITIES = new Set(['high', 'critical']);
const ALLOWLIST_PATH = fileURLToPath(new URL('../npm-audit-allowlist.json', import.meta.url));

function runAudit() {
  try {
    return execFileSync('npm', ['audit', '--omit=dev', '--json'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    // npm audit exits non-zero whenever it finds anything; the JSON is still on stdout.
    if (error.stdout) return error.stdout;
    throw error;
  }
}

function loadAllowlist() {
  const today = new Date().toISOString().slice(0, 10);
  const entries = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8')).advisories ?? [];
  return new Map(entries.map((entry) => [entry.id, { ...entry, expired: entry.expires < today }]));
}

/** Every high/critical advisory as { id, package, severity, title, url }. */
function findingsFrom(report) {
  if (report.error) throw new Error(`npm audit failed: ${JSON.stringify(report.error)}`);
  // Keyed by package + advisory: one advisory can be listed once per affected version range.
  const findings = new Map();
  for (const [name, vulnerability] of Object.entries(report.vulnerabilities ?? {})) {
    for (const via of vulnerability.via) {
      // String entries just point at another package's advisory, reported on its own.
      if (typeof via !== 'object' || !FAILING_SEVERITIES.has(via.severity)) continue;
      const id = via.url?.split('/').pop() ?? String(via.source);
      findings.set(`${name}:${id}`, {
        id,
        package: name,
        severity: via.severity,
        title: via.title,
        url: via.url,
      });
    }
  }
  return [...findings.values()];
}

const allowlist = loadAllowlist();
const findings = findingsFrom(JSON.parse(runAudit()));
let failed = false;

for (const finding of findings) {
  const allowed = allowlist.get(finding.id);
  const label = `${finding.severity.toUpperCase()} ${finding.package} ${finding.id}: ${finding.title}`;
  if (allowed && !allowed.expired) {
    console.log(`allowed (until ${allowed.expires}): ${label}\n  reason: ${allowed.reason}`);
  } else {
    failed = true;
    const why = allowed ? `allowlist entry expired ${allowed.expires}` : 'not allowlisted';
    console.error(`::error::${label} (${why}) ${finding.url ?? ''}`);
  }
}

console.log(`${findings.length} high/critical advisories checked in ${process.cwd()}.`);
if (failed) {
  console.error('Fix with `npm audit fix` / dependency upgrades, or add a reviewed, expiring allowlist entry.');
  process.exit(1);
}
