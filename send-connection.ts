import 'dotenv/config';
import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { parse } from 'csv-parse/sync';
import * as readline from 'readline';

async function askUser(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

const BRAVE_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CSV_FILE = 'cc-for-non-coders.csv';
const AUTH_FILE = 'auth.json';
const DEFAULT_SESSION_LIMIT = 15;
const REQUEST_TIMEOUT_MS = 60000; // 60 second timeout per request

// Result type for connection requests
type ConnectionResult = {
  success: boolean;
  userDeclined: boolean;
};

// Shared browser instance
let browser: Browser | null = null;
let context: BrowserContext | null = null;

async function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function randomDelay(min: number = 1000, max: number = 3000): Promise<void> {
  const delay = Math.random() * (max - min) + min;
  await sleep(delay);
}

function withTimeout<T>(promise: Promise<T>, ms: number, operation: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout: ${operation} took longer than ${ms}ms`)), ms)
    ),
  ]);
}

async function initBrowser(): Promise<{ browser: Browser; context: BrowserContext }> {
  if (browser && context) {
    return { browser, context };
  }

  console.log('[*] Launching browser...');
  browser = await chromium.launch({
    headless: false,
    args: ['--disable-blink-features=AutomationControlled'],
  });

  const contextOptions: any = {
    userAgent: BRAVE_USER_AGENT,
    viewport: { width: 1280, height: 720 },
  };

  if (existsSync(AUTH_FILE)) {
    contextOptions.storageState = AUTH_FILE;
  }

  context = await browser.newContext(contextOptions);
  console.log('[+] Browser ready');
  return { browser, context };
}

async function closeBrowser(): Promise<void> {
  if (context) {
    // Save auth state before closing
    try {
      await context.storageState({ path: AUTH_FILE });
    } catch (e) {
      // Ignore save errors on close
    }
  }
  if (browser) {
    await browser.close();
    browser = null;
    context = null;
  }
}

function readCSV(): Array<Record<string, string>> {
  const content = readFileSync(CSV_FILE, 'utf-8');
  return parse(content, { columns: true });
}

function writeCSV(records: Array<Record<string, string>>): void {
  const content = readFileSync(CSV_FILE, 'utf-8');
  const lines = content.split('\n');
  const headers = lines[0];
  const headerCols = parse(headers)[0];
  
  const output = [headers];
  for (const record of records) {
    const row = headerCols.map((col: string) => {
      const value = record[col] || '';
      // Escape quotes and wrap in quotes if needed
      if (value.includes(',') || value.includes('"') || value.includes('\n')) {
        return `"${value.replace(/"/g, '""')}"`;
      }
      return value;
    });
    output.push(row.join(','));
  }
  
  writeFileSync(CSV_FILE, output.join('\n'));
}

function markRecordAsSent(records: Array<Record<string, string>>, linkedinUrl: string): boolean {
  const record = records.find(r => r['Person Linkedin Url'] === linkedinUrl);
  if (record) {
    record['Email Sent'] = 'true';
    return true;
  }
  return false;
}

function removeRecord(records: Array<Record<string, string>>, linkedinUrl: string): Array<Record<string, string>> {
  return records.filter(r => r['Person Linkedin Url'] !== linkedinUrl);
}

function getUnprocessedRecords(sessionLimit: number = DEFAULT_SESSION_LIMIT): Array<Record<string, string>> {
  const records = readCSV();
  return records
    .filter(r => {
      const emailSent = String(r['Email Sent']).toLowerCase().trim();
      return emailSent !== 'true' && r['Person Linkedin Url'];
    })
    .slice(0, sessionLimit);
}

async function getConnectionNote(profileUrl: string): Promise<string> {
  // Load CSV and find matching contact by LinkedIn URL
  const content = readFileSync(CSV_FILE, 'utf-8');
  const records = parse(content, { columns: true }) as Array<Record<string, string>>;
  const contact = records.find(
    (c) => c['Person Linkedin Url'] === profileUrl
  );

  const firstName = contact?.['First Name'] || 'there';
  
  const message = `Hey ${firstName} — I run AI workshops in San Diego and I'm hosting one in February focused on helping non-developers leverage Claude Code.\n\nThought I'd reach out in case it's interesting.\n\nhttps://eventship.com/event/claude-code-for-non-coders\n\nIf not, all good — happy to stay connected.\n\n-Max`;
  
  return message;
}

async function sendConnectionRequestImpl(profileUrl: string, note: string = '', firstName: string = '', lastName: string = ''): Promise<ConnectionResult> {
   // Use pre-canned message
   let finalNote = note;
   if (!note) {
     try {
       console.log('[*] Generating message...');
       finalNote = await getConnectionNote(profileUrl);
       console.log(`[*] Message: "${finalNote}"`);
     } catch (error) {
       console.error('[!] Message generation failed:', error instanceof Error ? error.message : 'Unknown error');
       finalNote = '';
     }
   }

  const { context } = await initBrowser();
  const page = await context.newPage();

  try {
    // Handle first-time login
    if (!existsSync(AUTH_FILE)) {
      console.log('[*] First run detected. Please log in to LinkedIn...');
      await page.goto('https://www.linkedin.com/login', { waitUntil: 'domcontentloaded', timeout: 15000 });
      console.log('[*] Waiting for manual login... (this may take a minute)');
      await page.waitForURL('https://www.linkedin.com/feed/', { timeout: 5 * 60 * 1000 });
      console.log('[+] Login successful! Saving session...');
      await context!.storageState({ path: AUTH_FILE });
      console.log('[+] Session saved to auth.json');
    }

    console.log(`[*] Navigating to ${profileUrl}`);
    console.log(`[*] Button name: Invite ${firstName} ${lastName} to connect`);
    try {
      await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
    } catch (e) {
      console.log('[!] Network timeout, continuing anyway...');
    }
    await randomDelay(2000, 4000);

    // Check if already connected before attempting to send connection request
    console.log('[*] Checking connection status...');

    // Check for Message button (primary indicator of existing connection)
    const messageButton = page.getByRole('button', { name: 'Message', exact: true });
    if (await messageButton.isVisible({ timeout: 2000 }).catch(() => false)) {
      console.log('[*] Already connected to this person, skipping...');
      return { success: true, userDeclined: false };
    }

    // Check for "Connected" text or "1st" degree indicator
    const connectedIndicator = page.locator('text=/Connected|1st/i').first();
    if (await connectedIndicator.isVisible({ timeout: 2000 }).catch(() => false)) {
      console.log('[*] Already connected to this person (found connection indicator), skipping...');
      return { success: true, userDeclined: false };
    }

    // Check for pending connection request indicators
    console.log('[*] Checking for pending connection request...');

    // Check for "Pending" button
    const pendingButton = page.getByRole('button', { name: 'Pending', exact: true });
    if (await pendingButton.isVisible({ timeout: 2000 }).catch(() => false)) {
      console.log('[*] Connection request already pending, skipping...');
      return { success: true, userDeclined: false };
    }

    // Check for "Invitation sent" text
    const invitationSentText = page.getByText(/Invitation sent/i);
    if (await invitationSentText.isVisible({ timeout: 2000 }).catch(() => false)) {
      console.log('[*] Connection request already pending, skipping...');
      return { success: true, userDeclined: false };
    }

    // Ask user whether to connect
    const connectAnswer = await askUser(`Do you want to connect with ${firstName} ${lastName}? (y/n): `);
    if (connectAnswer !== 'y' && connectAnswer !== 'yes') {
      console.log('[*] User declined to connect, removing record from CSV...');
      return { success: false, userDeclined: true };
    }

    // Ask user whether to send a note
    const sendNoteAnswer = await askUser('Send with note? (y/n): ');
    const sendWithNote = sendNoteAnswer === 'y' || sendNoteAnswer === 'yes';

    // Step 1: Check if Connect/Invite button is on the main page
    console.log('[*] Looking for Connect button on main page...');
    const lastInitial = lastName ? lastName.charAt(0) : '';

    // Try "Invite FirstName LastName to connect" on main page
    console.log(`[*] Trying "Invite ${firstName} ${lastName} to connect" on main page...`);
    let connectButton = page.getByRole('button', { name: `Invite ${firstName} ${lastName} to connect` });

    // Try "Invite FirstName L. to connect" on main page
    if (!(await connectButton.isVisible({ timeout: 2000 }).catch(() => false))) {
      console.log(`[*] Trying "Invite ${firstName} ${lastInitial}. to connect" on main page...`);
      connectButton = page.getByRole('button', { name: `Invite ${firstName} ${lastInitial}. to connect` });
    }

    if (await connectButton.isVisible({ timeout: 2000 }).catch(() => false)) {
      // Connect button found on main page
      const buttonText = await connectButton.textContent();
      console.log(`[*] Clicking Connect button: "${buttonText?.trim()}"`);
      await connectButton.click();
      await randomDelay(1500, 2500);
    } else {
      // Step 2: Click "More actions" and look for "Invite to connect"
      console.log('[*] Connect not on main page. Clicking "More actions"...');
      const moreButton = page.getByRole('button', { name: 'More actions' });

      if (!(await moreButton.isVisible({ timeout: 2000 }).catch(() => false))) {
        console.log('[!] More actions button not found');
        return { success: false, userDeclined: false };
      }

      await moreButton.click();
      await randomDelay(1000, 1500);

      // Wait for dropdown to appear
      await page.waitForSelector('.artdeco-dropdown__content', { timeout: 3000 }).catch(() => {});

      // Check for "Withdraw" option (indicates pending request)
      const withdrawButton = page.getByRole('button', { name: /Withdraw/i });
      if (await withdrawButton.isVisible({ timeout: 2000 }).catch(() => false)) {
        console.log('[*] Connection request already pending, skipping...');
        await page.keyboard.press('Escape');
        return { success: true, userDeclined: false };
      }

      // Look for Connect button in dropdown - try multiple patterns
      console.log('[*] Looking for Connect button in dropdown...');

      // First try "Invite FirstName LastName to connect" pattern
      console.log(`[*] Trying "Invite ${firstName} ${lastName} to connect" in dropdown...`);
      connectButton = page.getByRole('button', { name: `Invite ${firstName} ${lastName} to connect` });

      // Fallback: try "Invite FirstName L. to connect" (first name + last initial)
      if (!(await connectButton.isVisible({ timeout: 2000 }).catch(() => false))) {
        console.log(`[*] Trying "Invite ${firstName} ${lastInitial}. to connect" in dropdown...`);
        connectButton = page.getByRole('button', { name: `Invite ${firstName} ${lastInitial}. to connect` });
      }

      if (!(await connectButton.isVisible({ timeout: 2000 }).catch(() => false))) {
        console.log('[!] Connect button not found in dropdown, skipping profile');
        await page.keyboard.press('Escape');
        return { success: false, userDeclined: false };
      }

      const buttonText = await connectButton.textContent();
      console.log(`[*] Clicking Connect button: "${buttonText?.trim()}"`);
      await connectButton.click();
      await randomDelay(1500, 2500);
    }

    // Handle the "Add a note to your invitation?" dialog
    console.log('[*] Waiting for modal to appear...');

    // Wait for the modal to appear
    const modalAppeared = await page.waitForSelector('[role="dialog"], .artdeco-modal', { timeout: 5000 }).catch(() => null);
    if (!modalAppeared) {
      console.log('[!] Modal did not appear after clicking Connect');
    } else {
      console.log('[+] Modal appeared');
    }
    await randomDelay(500, 1000);

    if (!sendWithNote) {
      // User chose not to send a note
      console.log('[*] Sending without note...');
      const sendWithoutNoteButton = page.getByRole('button', { name: 'Send without a note' });
      if (await sendWithoutNoteButton.isVisible({ timeout: 3000 }).catch(() => false)) {
        await sendWithoutNoteButton.click();
        await randomDelay(2000, 3000);
        console.log('[+] Connection request sent without note!');
        return { success: true, userDeclined: false };
      } else {
        console.log('[!] "Send without a note" button not found');
      }
    } else {
      // User chose to send a note
      console.log('[*] Looking for "Add a note" button...');

      // Try multiple selectors for Add a note button
      let addNoteButton = page.getByRole('button', { name: 'Add a note' });
      if (!(await addNoteButton.isVisible({ timeout: 2000 }).catch(() => false))) {
        addNoteButton = page.locator('button:has-text("Add a note")').first();
      }
      if (!(await addNoteButton.isVisible({ timeout: 2000 }).catch(() => false))) {
        // Try aria-label
        addNoteButton = page.locator('button[aria-label*="Add a note"]').first();
      }

      if (await addNoteButton.isVisible({ timeout: 3000 }).catch(() => false)) {
        await addNoteButton.click();
        await randomDelay(1000, 2000);

        // Now the note textarea should appear
        console.log('[*] Looking for message input...');
        const textarea = page.getByRole('textbox', { name: /Please limit personal note/i });

        // Fallback to placeholder-based selector
        const textareaFallback = page.getByPlaceholder('Ex: We know each other from');
        const activeTextarea = await textarea.isVisible().catch(() => false) ? textarea : textareaFallback;

        if (await activeTextarea.isVisible({ timeout: 3000 }).catch(() => false)) {
          console.log('[*] Adding note...');
          await activeTextarea.click();
          await randomDelay(500, 1000);

          // Fill the note (faster than typing char by char)
          await activeTextarea.fill(finalNote);

          await randomDelay(1000, 2000);
        } else {
          console.log('[!] Textarea not found');
        }
      } else {
        // Fallback: check for old-style "Send with note" button
        console.log('[*] Looking for "Send with note" button (fallback)...');
        const sendWithNoteButton = page.locator('button:has-text("Send with note"), button:has-text("send with note")').first();

        if (await sendWithNoteButton.isVisible({ timeout: 2000 }).catch(() => false)) {
          await sendWithNoteButton.click();
          await randomDelay(1000, 2000);

          const textarea = page.locator('textarea').first();
          if (await textarea.isVisible()) {
            await textarea.fill(finalNote);
            await randomDelay(1000, 2000);
          }
        } else {
          console.log('[!] "Add a note" button not found');
        }
      }
    }

    // Send the request - look for "Send invitation" button in the modal
    console.log('[*] Sending connection request...');
    const modal = page.locator('[role="dialog"], .artdeco-modal').first();
    let sendButton = modal.getByRole('button', { name: 'Send invitation' });

    if (!(await sendButton.isVisible({ timeout: 2000 }).catch(() => false))) {
      // Fallback to Send button within the modal only
      sendButton = modal.getByRole('button', { name: 'Send', exact: true });
    }

    if (!(await sendButton.isVisible({ timeout: 2000 }).catch(() => false))) {
      // Last resort - any Send button in modal
      sendButton = modal.locator('button:has-text("Send")').first();
    }

    // Wait for send button to be enabled (it's disabled until note is entered)
    await sendButton.waitFor({ state: 'visible', timeout: 5000 });
    await sendButton.click();
    
    await randomDelay(2000, 3000);
    console.log('[+] Connection request sent!');
    return { success: true, userDeclined: false };

  } catch (error) {
    console.error('[!] Error:', error instanceof Error ? error.message : 'Unknown error');
    return { success: false, userDeclined: false };
  } finally {
    await page.close();
  }
}

async function sendConnectionRequest(profileUrl: string, note: string = '', firstName: string = '', lastName: string = ''): Promise<ConnectionResult> {
  try {
    return await withTimeout(
      sendConnectionRequestImpl(profileUrl, note, firstName, lastName),
      REQUEST_TIMEOUT_MS,
      `connection request to ${profileUrl}`
    );
  } catch (error) {
    console.error('[!] Request failed:', error instanceof Error ? error.message : 'Unknown error');
    return { success: false, userDeclined: false };
  }
}

// Usage
async function main() {
  const profileUrl = process.argv[2];
  const sessionLimit = parseInt(process.argv[3] || String(DEFAULT_SESSION_LIMIT), 10);

  // Handle cleanup on exit
  process.on('SIGINT', async () => {
    console.log('\n[*] Interrupted, cleaning up...');
    await closeBrowser();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    console.log('\n[*] Terminated, cleaning up...');
    await closeBrowser();
    process.exit(0);
  });

  try {
    // Initialize browser once at the start
    await initBrowser();

    if (profileUrl) {
      // Single profile mode - look up name from CSV
      const allRecords = readCSV();
      const contact = allRecords.find(r => r['Person Linkedin Url'] === profileUrl);
      const firstName = contact?.['First Name'] || '';
      const lastName = contact?.['Last Name'] || '';

      console.log(`[*] Sending request to: ${profileUrl}`);
      const result = await sendConnectionRequest(profileUrl, '', firstName, lastName);
      if (result.userDeclined) {
        const allRecords = readCSV();
        const updatedRecords = removeRecord(allRecords, profileUrl);
        writeCSV(updatedRecords);
        console.log('[*] Record removed from CSV');
      } else if (result.success) {
        const allRecords = readCSV();
        markRecordAsSent(allRecords, profileUrl);
        writeCSV(allRecords);
        console.log('[+] Record marked as sent in CSV');
      }
    } else {
      // Batch mode
      console.log(`[*] Starting batch session (limit: ${sessionLimit} records)`);
      const records = getUnprocessedRecords(sessionLimit);

      if (records.length === 0) {
        console.log('[!] No unprocessed records found');
        return;
      }

      console.log(`[*] Processing ${records.length} records...`);
      let processedCount = 0;

      for (const record of records) {
        const profileUrl = record['Person Linkedin Url'];
        const firstName = record['First Name'];
        const lastName = record['Last Name'];
        const title = record['Title'] || '';

        // Skip CTOs and Chief Technology Officers
        if (title.toLowerCase().includes('cto') || title.toLowerCase().includes('chief technology officer')) {
          console.log(`\n[*] Skipping ${firstName} ${lastName} (${title}) - CTO/Chief Technology Officer`);
          continue;
        }

        console.log(`\n[*] Processing ${processedCount + 1}/${records.length}: ${firstName} ${lastName}`);
        console.log(`    Profile: ${profileUrl}`);

        const result = await sendConnectionRequest(profileUrl, '', firstName, lastName);

        if (result.userDeclined) {
          const allRecords = readCSV();
          const updatedRecords = removeRecord(allRecords, profileUrl);
          writeCSV(updatedRecords);
          console.log(`[*] Record removed from CSV`);
        } else if (result.success) {
          const allRecords = readCSV();
          markRecordAsSent(allRecords, profileUrl);
          writeCSV(allRecords);
          console.log(`[+] Marked as sent`);
          processedCount++;
        } else {
          console.log(`[!] Failed to send request`);
        }

        // Add delay between requests
        if (processedCount < records.length) {
          await randomDelay(5000, 8000);
        }
      }

      console.log(`\n[+] Session complete. Processed ${processedCount}/${records.length} records`);
    }
  } finally {
    await closeBrowser();
  }
}

main().catch(async (err) => {
  console.error(err);
  await closeBrowser();
  process.exit(1);
});
