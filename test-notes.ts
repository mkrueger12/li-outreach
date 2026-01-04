import 'dotenv/config';
import { readFileSync } from 'fs';
import { parse } from 'csv-parse/sync';
import { getConnectionNote } from './src/ai-module';

const CSV_FILE = 'cc-for-non-coders.csv';
const DEFAULT_SESSION_LIMIT = 2;

function readCSV(): Array<Record<string, string>> {
  const content = readFileSync(CSV_FILE, 'utf-8');
  return parse(content, { columns: true });
}

function getUnprocessedRecords(sessionLimit: number = DEFAULT_SESSION_LIMIT): Array<Record<string, string>> {
  const records = readCSV();
  return records
    .filter(r => r['Email Sent'] !== 'true' && r['Person Linkedin Url'])
    .slice(0, sessionLimit);
}

async function testGenerateNotes() {
   let profileUrl = process.argv[2];
   const sessionLimit = parseInt(process.argv[3] || String(DEFAULT_SESSION_LIMIT), 10);

   // Use first record's LinkedIn URL as default if no profile URL provided
   if (!profileUrl) {
     const records = readCSV();
     if (records.length > 0 && records[0]['Person Linkedin Url']) {
       profileUrl = records[0]['Person Linkedin Url'];
     }
   }

  if (profileUrl) {
    // Single profile mode
    console.log(`[*] Testing note generation for: ${profileUrl}\n`);
    try {
      const note = await getConnectionNote(profileUrl);
      console.log(`[+] Generated note:\n"${note}"\n`);
      console.log(`[✓] Note length: ${note.length} characters\n`);
    } catch (error) {
      console.error('[!] Error generating note:', error instanceof Error ? error.message : 'Unknown error');
      process.exit(1);
    }
  } else {
    // Batch mode
    console.log(`[*] Testing note generation for ${sessionLimit} records\n`);
    const records = getUnprocessedRecords(sessionLimit);
    
    if (records.length === 0) {
      console.log('[!] No unprocessed records found');
      process.exit(0);
    }

    console.log(`[*] Found ${records.length} unprocessed records\n`);

    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      const profileUrl = record['Person Linkedin Url'];
      const firstName = record['First Name'];
      const lastName = record['Last Name'];
      const title = record['Title'];
      const company = record['Company Name'];

      console.log(`\n${'='.repeat(80)}`);
      console.log(`[${i + 1}/${records.length}] ${firstName} ${lastName}`);
      console.log(`${'='.repeat(80)}`);
      console.log(`Title:  ${title}`);
      console.log(`Company: ${company}`);
      console.log(`Profile: ${profileUrl}`);
      console.log(`${'-'.repeat(80)}`);

      try {
        const note = await getConnectionNote(profileUrl);
        console.log(`Generated note:\n"${note}"\n`);
        console.log(`Note length: ${note.length} characters\n`);
      } catch (error) {
        console.error('[!] Error generating note:', error instanceof Error ? error.message : 'Unknown error');
      }
    }

    console.log(`\n${'='.repeat(80)}`);
    console.log(`[+] Test complete. Generated ${records.length} notes.\n`);
  }
}

testGenerateNotes().catch(console.error);
