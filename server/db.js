import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import path from 'path';

// Open or create the local SQLite database
export async function initializeDb() {
  const dbPath = path.join(process.cwd(), 'database.sqlite');
  
  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  // Create the video links table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS video_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      poster TEXT,
      description TEXT,
      tags TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // User Watchlist table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      movie_key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      year TEXT,
      language TEXT,
      industry TEXT,
      poster TEXT,
      source TEXT,
      page_url TEXT,
      wiki_url TEXT,
      status TEXT DEFAULT 'planned',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // User Watch History & Activity for Personalized Recommendations
  await db.exec(`
    CREATE TABLE IF NOT EXISTS watch_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      movie_key TEXT NOT NULL,
      title TEXT NOT NULL,
      language TEXT,
      industry TEXT,
      year TEXT,
      studio TEXT,
      action TEXT DEFAULT 'view',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Multi-language Subtitle registry
  await db.exec(`
    CREATE TABLE IF NOT EXISTS subtitles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      movie_key TEXT NOT NULL,
      title TEXT NOT NULL,
      lang_code TEXT NOT NULL,
      lang_label TEXT NOT NULL,
      format TEXT DEFAULT 'vtt',
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(movie_key, lang_code)
    )
  `);

  // Phase 2: Saved Filter Presets
  await db.exec(`
    CREATE TABLE IF NOT EXISTS filter_presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tab TEXT DEFAULT 'discovery',
      filters_json TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Phase 3B: Custom Collections & Items
  await db.exec(`
    CREATE TABLE IF NOT EXISTS collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      color TEXT DEFAULT '#7c6af7',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS collection_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL,
      movie_key TEXT NOT NULL,
      title TEXT NOT NULL,
      year TEXT DEFAULT '',
      poster TEXT DEFAULT '',
      page_url TEXT DEFAULT '',
      position INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(collection_id, movie_key)
    )
  `);

  // Phase 3B: Personal Movie Metadata (ratings, notes, tags, watched, favourite, priority)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS movie_user_meta (
      movie_key TEXT PRIMARY KEY,
      title TEXT DEFAULT '',
      rating REAL DEFAULT 0,
      notes TEXT DEFAULT '',
      tags TEXT DEFAULT '',
      watched INTEGER DEFAULT 0,
      favourite INTEGER DEFAULT 0,
      priority TEXT DEFAULT 'medium',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Phase 3I: App Settings KV Store
  await db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Item 2: Persistent Scheduled Downloads
  await db.exec(`
    CREATE TABLE IF NOT EXISTS scheduled_downloads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT DEFAULT '',
      download_mode TEXT DEFAULT 'video',
      run_at TEXT NOT NULL,
      status TEXT DEFAULT 'scheduled',
      error TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Feature 1: Mood History & Not-Interested Dismissals
  await db.exec(`
    CREATE TABLE IF NOT EXISTS mood_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mood TEXT NOT NULL,
      time_available TEXT DEFAULT 'any',
      company TEXT DEFAULT 'alone',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS mood_dismissed (
      movie_key TEXT PRIMARY KEY,
      title TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Feature 2: Cross-Device Remote Resume Progress
  await db.exec(`
    CREATE TABLE IF NOT EXISTS remote_progress (
      file_key TEXT PRIMARY KEY,
      position REAL DEFAULT 0,
      duration REAL DEFAULT 0,
      device_name TEXT DEFAULT 'Local',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Safe additive columns on watchlist (ignore if already present)
  const safeAlter = async (sql) => { try { await db.exec(sql); } catch {} };
  await safeAlter(`ALTER TABLE watchlist ADD COLUMN priority TEXT DEFAULT 'medium'`);
  await safeAlter(`ALTER TABLE watchlist ADD COLUMN rating REAL DEFAULT 0`);
  await safeAlter(`ALTER TABLE watchlist ADD COLUMN notes TEXT DEFAULT ''`);
  await safeAlter(`ALTER TABLE watchlist ADD COLUMN tags TEXT DEFAULT ''`);
  await safeAlter(`ALTER TABLE watchlist ADD COLUMN position INTEGER DEFAULT 0`);

  return db;
}
