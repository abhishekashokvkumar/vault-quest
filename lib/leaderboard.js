'use strict';

// Leaderboard of the fastest wins, persisted as JSON.
// File: $APP_DATA/leaderboard.json, else ./data/leaderboard.json (next to server.js).
// Writes are atomic: write a temp file, fsync, then rename over the old file.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');

const MAX = cfg.PLAYER_SLOTS.length; // up to 8 players
const CATEGORIES = [...Array.from({ length: MAX }, (_, i) => String(i + 1)), 'all'];
const KEEP_PER_COUNT = 50; // keep the best 50 runs per player count on disk

function defaultDataDir() {
  return process.env.APP_DATA ? path.resolve(process.env.APP_DATA) : path.join(__dirname, '..', 'data');
}

function byTime(a, b) {
  return a.timeMs - b.timeMs || String(a.date).localeCompare(String(b.date));
}

function sanitizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const players = Math.round(Number(e.players));
  const timeMs = Math.round(Number(e.timeMs));
  if (!(players >= 1 && players <= MAX) || !(timeMs >= 0)) return null;
  const slots = Array.isArray(e.slots) ? e.slots
    .filter((s) => s && Number(s.id) >= 1 && Number(s.id) <= MAX)
    .map((s) => ({ id: Number(s.id), armour: cfg.TIERS.includes(s.armour) ? s.armour : cfg.PLAYER_START_ARMOUR }))
    .slice(0, MAX) : [];
  const date = Number.isNaN(Date.parse(e.date)) ? new Date().toISOString() : new Date(e.date).toISOString();
  return {
    id: typeof e.id === 'string' && e.id ? e.id.slice(0, 32) : crypto.randomBytes(6).toString('hex'),
    timeMs,
    players,
    slots,
    date,
    fake: Boolean(e.fake),
  };
}

class Leaderboard {
  constructor({ dir = defaultDataDir(), file = 'leaderboard.json' } = {}) {
    this.dir = dir;
    this.file = path.join(dir, file);
    this.entries = [];
    this.load();
  }

  load() {
    let raw;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Leaderboard: cannot read', this.file, err.message);
      this.entries = [];
      return;
    }
    try {
      const data = JSON.parse(raw);
      const list = Array.isArray(data) ? data : Array.isArray(data.entries) ? data.entries : [];
      this.entries = list.map(sanitizeEntry).filter(Boolean);
    } catch (err) {
      // Keep the broken file for inspection and start empty
      const bad = `${this.file}.bad-${Date.now()}`;
      try { fs.renameSync(this.file, bad); } catch (_) {}
      console.error(`Leaderboard: ${this.file} is not valid JSON (moved to ${bad})`);
      this.entries = [];
    }
  }

  save() {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const body = JSON.stringify({ version: 1, entries: this.entries }, null, 2);
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, body);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
  }

  _prune() {
    const keep = [];
    for (let n = 1; n <= MAX; n++) {
      keep.push(...this.entries.filter((e) => e.players === n).sort(byTime).slice(0, KEEP_PER_COUNT));
    }
    this.entries = keep;
  }

  // Ranked list for a tab: '1'..'8' or 'all'
  ranked(category = 'all') {
    const cat = String(category);
    const list = cat === 'all' ? this.entries.slice() : this.entries.filter((e) => String(e.players) === cat);
    return list.sort(byTime);
  }

  top(category = 'all', n = cfg.LEADERBOARD_TOP) {
    return this.ranked(category).slice(0, n).map((e, i) => ({ rank: i + 1, ...e }));
  }

  // All tabs at once (what the TV and the phone get)
  snapshot(n = cfg.LEADERBOARD_TOP) {
    const tabs = {};
    for (const c of CATEGORIES) tabs[c] = this.top(c, n);
    return { categories: CATEGORIES, top: n, tabs, total: this.entries.length };
  }

  // Add a finished run; returns where it landed.
  add(run) {
    const entry = sanitizeEntry({ ...run, id: undefined });
    if (!entry) throw new Error('Invalid run');
    this.entries.push(entry);
    this._prune();
    this.save();
    const rank = this.ranked(String(entry.players)).findIndex((e) => e.id === entry.id) + 1;
    const rankAll = this.ranked('all').findIndex((e) => e.id === entry.id) + 1;
    return {
      entryId: entry.id,
      category: String(entry.players),
      rank: rank || null,             // rank among runs with the same number of players
      rankAll: rankAll || null,
      record: rank === 1,             // "New record!" = best time for this number of players
      recordAll: rankAll === 1,
      timeMs: entry.timeMs,
    };
  }

  reset() {
    this.entries = [];
    this.save();
  }
}

module.exports = { Leaderboard, CATEGORIES, defaultDataDir };
