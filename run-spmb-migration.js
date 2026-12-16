#!/usr/bin/env node
// Migration runner for spmb_student_applications missing columns
// Usage: node run-spmb-migration.js

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const db = require('./db');

async function runMigration() {
  const migrationsDir = path.join(process.cwd(), 'migrations');
  const filename = '20261217_spmb_student_applications_missing_columns.sql';
  const filePath = path.join(migrationsDir, filename);

  if (!fs.existsSync(filePath)) {
    console.error(`❌ File not found: ${filePath}`);
    process.exit(1);
  }

  // Ensure migrations_history table exists
  await db.query(`
    CREATE TABLE IF NOT EXISTS migrations_history (
      id INT AUTO_INCREMENT PRIMARY KEY,
      filename VARCHAR(255) NOT NULL UNIQUE,
      executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // Check if already executed
  const executed = await db.query('SELECT filename FROM migrations_history WHERE filename = ?', [filename]);
  if (executed.length > 0) {
    console.log(`⏭️  Already executed: ${filename}`);
    return;
  }

  // Read and execute
  const sql = fs.readFileSync(filePath, 'utf8');
  console.log(`▶️  Executing: ${filename}`);

  try {
    await db.runMultiple(sql);
    await db.query('INSERT INTO migrations_history (filename) VALUES (?)', [filename]);
    console.log(`✅ Completed: ${filename}`);
  } catch (e) {
    console.error(`❌ Failed: ${filename}`, e.message);
    process.exit(1);
  }
}

// Verify columns exist
async function verifyColumns() {
  const columns = [
    'bukti_pembayaran_path',
    'biaya_pendaftaran',
    'source_student_id',
    'dokumen_lainnya',
    'va_number',
    'va_distributed_at',
    'jadwal_kehadiran'
  ];

  console.log('\n🔍 Verifying columns...');
  
  const results = await db.query(`
    SELECT 
      COLUMN_NAME,
      COLUMN_TYPE,
      IS_NULLABLE,
      COLUMN_DEFAULT
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'spmb_student_applications'
      AND COLUMN_NAME IN (${columns.map(() => '?').join(',')})
    ORDER BY ORDINAL_POSITION
  `, columns);

  console.log('\n📋 Column verification results:');
  console.log('─'.repeat(80));
  console.log(`${'Column Name'.padEnd(30)} ${'Type'.padEnd(25)} ${'Nullable'.padEnd(10)} ${'Default'}`);
  console.log('─'.repeat(80));
  
  for (const col of columns) {
    const found = results.find(r => r.COLUMN_NAME === col);
    if (found) {
      console.log(`${col.padEnd(30)} ${found.COLUMN_TYPE.padEnd(25)} ${found.IS_NULLABLE.padEnd(10)} ${found.COLUMN_DEFAULT || 'NULL'}`);
    } else {
      console.log(`${col.padEnd(30)} ${'❌ MISSING'.padEnd(25)} ${'-'.padEnd(10)} ${'-'}`);
    }
  }
  console.log('─'.repeat(80));
  
  const missing = columns.filter(c => !results.find(r => r.COLUMN_NAME === c));
  if (missing.length === 0) {
    console.log('\n✅ All 7 columns verified successfully!');
  } else {
    console.log(`\n❌ Missing columns: ${missing.join(', ')}`);
    process.exit(1);
  }
}

// Main
async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║  SPMB Student Applications - Missing Columns Migration       ║');
  console.log('╚══════════════════════════════════════════════════════════════╝\n');

  await runMigration();
  await verifyColumns();
  
  console.log('\n🎉 Migration completed successfully!');
  process.exit(0);
}

main().catch(err => {
  console.error('❌ Migration failed:', err.message);
  process.exit(1);
});