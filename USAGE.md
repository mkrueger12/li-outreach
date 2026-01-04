# LinkedIn Outreach Tool Usage

## Single Profile Mode
Send a request to a specific profile:
```bash
bun send-connection.ts "https://www.linkedin.com/in/person-name/"
```

With AI-generated note:
```bash
bun send-connection.ts "https://www.linkedin.com/in/person-name/" --ai
```

## Batch Mode
Process up to 10 records (default):
```bash
bun send-connection.ts
```

Process custom number of records:
```bash
bun send-connection.ts "" 20
```

With AI-generated notes:
```bash
bun send-connection.ts "" 10 --ai
```

## How It Works

1. **Batch Processing**: In batch mode, the script reads `cc-for-non-coders.csv` and processes unprocessed records (where `Email Sent` is not `true`)
2. **Session Limit**: Only processes up to the specified limit (default: 10) per session
3. **CSV Tracking**: After successfully sending a connection request, the `Email Sent` column is marked as `true`
4. **Delays**: Random 5-8 second delays between requests to avoid rate limiting

## Test Mode (Preview AI-Generated Notes)

Preview AI-generated notes without any browser interaction:

Single profile test:
```bash
bun test-notes.ts "https://www.linkedin.com/in/person-name/"
```

Batch mode test (default 2 records):
```bash
bun test-notes.ts
```

Batch mode with custom limit:
```bash
bun test-notes.ts "" 5
```

This generates notes and displays them without navigating to LinkedIn, sending connection requests, or modifying the CSV file.

## CSV Column

The script uses the `Email Sent` column to track which records have been processed:
- `false` or empty = unprocessed
- `true` = connection request sent

Make sure your CSV has this column header.
