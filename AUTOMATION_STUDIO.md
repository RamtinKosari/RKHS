# Automation Studio

Open **Automation** to connect local RKHS events to ordered actions. Start with a recipe or create a workflow, select a trigger, add and reorder actions, save, then enable it. Run a saved workflow with a sample event to test it. Test runs execute real actions against local data.

## Triggers

- **File uploaded to Storage** supports an optional extension filter such as .pdf.
- **Planner timer stopped** and **Planner item completed** support event type filters.
- **Finance transaction added** supports income or expense filtering and a minimum amount.
- **Creative document saved** supports document type filtering.
- **News matches a topic** supports an optional case-sensitive topic name filter.
- **Daily**, **weekly** and **monthly** schedules use the selected time and IANA time zone. Monthly schedules use the last valid day when the selected day is absent.

## Actions

- **Copy PDF to Bookshelf Inbox** copies an uploaded PDF to Documents/Bookshelf/Inbox.
- **Copy uploaded file to folder** copies into a relative Storage folder without removing the source.
- **Create a weekly activity report** writes Markdown under Reports/Automation.
- **Create weekly news digest** writes matching articles from the last seven days under Reports/News and requires a schedule trigger.
- **Create a Planner task** supports a title template and a due date offset.
- **Send an inbox notification** displays a message in Automation Inbox and an in-app alert.
- **Export a creative snapshot** writes the saved document as JSON under Reports/Automation/Creative snapshots. Asset references are included, but image files require a separate backup.
- **Check the monthly budget** creates an inbox alert when the expense category reaches its configured budget.
- **Record event in run history** records the event for inspection.

Title and message templates can use fields such as {title}, {category} and {kind}. File copies use unique names. Actions are limited to the built-in operations and cannot run arbitrary commands.

## Operation

The backend starts a worker on its first request and checks the queue every five seconds. The backend must remain running. A schedule can be missed if the server is offline for the entire scheduled day. Weekly reports include uploads observed while a report workflow is enabled.

Use **Run history** to inspect results and retry failed runs. Retrying a partially completed workflow can repeat earlier actions. Use **Inbox** to review and mark notifications read.

Definitions, runs and notifications are stored in `.local/automation/data.sqlite3`. Set `RKHS_AUTOMATION_DB` to override the path or `RKHS_AUTOMATION_WORKER=0` to disable the worker. Back up the database using SQLite facilities or while the backend is stopped.

Anyone with server access can manage workflows and run actions. Use RKHS on a trusted network with appropriate access controls.

## Verification

```bash
python3 -m unittest Backend.tests.test_studios -v
```

## News notifications

In News → Topics, enable inbox notifications and select a sound for each topic. Automation’s News matches a topic trigger can select an existing topic. The inbox also filters by topic. News notification actions append a short excerpt from the feed summary and link to the source. Templates support {title}, {category}, {kind}, {summary}, {source} and {url}.

Use Automation → Inbox to test or mute sounds in the current browser. Audio requires an open RKHS page and may require a browser interaction first. Existing notifications do not replay when the page opens.

Workflow inbox actions have their own **Notification sound** selector. Choose **Use topic sound** to inherit the matched News topic’s sound, or select a sound for this action. **Preview sound** plays the selection in the browser.

Edit the **Message template** to use {title}, {summary}, {category}, {kind}, {source} and {url}. **Use news template** inserts the RKHS Checkout format. The preview uses example values. Existing news templates without {summary} still receive an automatic excerpt and source.

## Global notification center

The bell in the RKHS header opens the notification center from any tab. New notifications appear in the top-right corner while the site is open. Dismissing a popup leaves the notification unread. Open the center to review unread or all notifications, mark individual entries read or unread, or mark everything read.

Automation and News notifications use the existing Automation database. Planner reminders are also stored there, with their scheduled time. The server checks reminders every 30 seconds and recovers up to seven days of missed reminders after downtime. Completed items are skipped. The browser checks the inbox every 15 seconds. Older unread items remain in the list without replaying popups or sounds on page load.

The existing sound setting in Automation → Inbox controls browser audio. Browsers may require an interaction before playing sound. Optional Planner desktop notifications still require browser permission. The server must run for scheduled reminders to be collected promptly.
