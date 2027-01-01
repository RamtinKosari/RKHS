# Planner & Calendar

The Planner tab brings tasks, events and study blocks into one calendar. Open it from the top navigation.

## Calendar and tasks

- Switch between day, week and month views. Use the arrows to move through periods and Today to return to the current date.
- Select **New item** or the plus sign on a day to schedule a task, event or study block. Set a start, optional end and deadline, and an optional reminder.
- Repeat items daily, weekly, monthly or yearly, with an optional last date. Monthly and yearly repeats use the last valid day when the original day does not exist in that month.
- Select an item to edit or delete the entire series. Changing the schedule clears per-occurrence task statuses. Completing a repeating task affects that occurrence only.
- The **Board** shows all non-repeating tasks and repeating tasks in the displayed week. Drag cards between columns or use the status picker.

Times are entered in the item's IANA time zone, which defaults to the browser's zone. Calendar views display times in the browser's zone. Recurrences retain their local wall time across daylight-saving changes.

## Study and time tracking

Use **Study** to see scheduled study blocks and start a named study timer. The play button on a task or study block starts a timer linked to that item. One timer can run at a time across the server. It continues across page reloads until stopped.

Use **Log time** to add a completed session manually. The time log can remove finished sessions. **Stats** shows tracked time for today, this week, this month and this year, plus a seven-day chart and study totals. Weeks start on Monday. Statistics use the browser's local time zone and split sessions at period boundaries.

## Linked resources

The item editor can link a book from Bookshelf. Selecting that link opens the book's detail view. It can also link a Markdown note by its path relative to Storage, such as `Documents/Research/reading.md`. Selecting a note opens a read-only Markdown preview. Links refer to existing resources, so moving or deleting a linked file can break its link.

## Reminders

Reminders appear inside RKHS while a browser has the app open. Use **Enable notifications** to request desktop notification permission when the browser supports it. Browser notifications may require HTTPS or localhost. A sleeping or closed browser can miss reminders. The app checks every 30 seconds and recognizes reminders up to 90 seconds after their scheduled time.

A reminder uses the deadline when one is set, otherwise the start. Completed tasks do not trigger reminders.

## Storage and setup

Planner data is stored in `.local/planner/planner.sqlite3` at the repository root. Set `RKHS_PLANNER_DB` to an absolute file path to override it. The database is excluded from Git. Back it up with the backend stopped or use SQLite's backup facility.

Planner data and timers are shared by everyone with access to the RKHS server. The Planner does not provide individual accounts or access controls.

The tab uses the existing Flask backend and Next.js frontend. Restart the backend after updating the code.

## Verification

Run the planner tests from the repository root.

```bash
python3 -m unittest Backend.tests.test_planner -v
```
